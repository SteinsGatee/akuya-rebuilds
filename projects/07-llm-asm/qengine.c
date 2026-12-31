/* Dense Qwen2 / Qwen3 streaming decoder. Python supplies a checked directory of
   tensor offsets, not floating point weights. The mapped GGUF stays read-only. */
#define _POSIX_C_SOURCE 200809L
#include <fcntl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include "quant.h"

typedef unsigned int U;
typedef struct {
    char magic[4];
    U width, hidden, depth, heads, kv, dim, context, vocab;
    float epsilon, theta;
} Config;
typedef struct { uint64_t offset; U type, present; } Ref;
typedef struct {
    Ref norm, q, qb, k, kb, v, vb, qnorm, knorm, output, ff_norm, gate, up, down;
} Layer;
_Static_assert(sizeof(Config)==44 && sizeof(Ref)==16 && sizeof(Layer)==14*16, "wire record alignment");

static Config cfg;
static Layer *layers;
static Ref embed, norm, readout;
static const uint8_t *model;
static size_t model_size;
static float *state, *input, *q, *k_cache, *v_cache, *scores, *heads, *gate, *up;
static float *delta, *gains, *cosine, *sine, *logits;
static Packed packed;

static void fail(const char *text) {
    fprintf(stderr, "qengine: %s\n", text);
    exit(1);
}

static void *array(size_t count, size_t width) {
    void *data = calloc(count, width);
    if (!data) fail("allocation failed");
    return data;
}

static float *vector(size_t count) { return array(count, sizeof(float)); }
static void read_bytes(void *dest, size_t bytes) {
    if (fread(dest, 1, bytes, stdin) != bytes) fail("truncated command");
}

static size_t checked(Ref r, U cols, U rows) {
    size_t stride = row_size(r.type, cols);
    if (!r.present || !stride || r.offset > model_size || stride*rows > model_size - r.offset)
        fail("tensor missing or outside model");
    return stride;
}

static void fetch(float *dest, Ref r, U dims) {
    checked(r, dims, 1);
    unpack(dest, model + r.offset, r.type, dims);
}

static void add_bias(float *dest, Ref r, U dims) {
    if (!r.present) return;
    fetch(gains, r, dims);
    axpy(dest, gains, dims, 1);
}

static void rms(float *y, const float *x, const float *scale, U n) {
    float factor = 1.0f / sqrtf(dot32(x, x, n) / n + cfg.epsilon);
    for (U j = 0; j < n; j++) y[j] = scale[j] * x[j] * factor;
}

/* Workers share one immutable row job and never write the same output row. */
typedef struct {
    U id;
    float *scratch;
    pthread_t thread;
} Worker;
typedef struct {
    const float *x;
    float *y;
    Ref matrix;
    size_t stride;
    U rows, cols;
} Job;

static Worker *workers;
static U worker_count, epoch, waiting;
static int shutdown_requested;
static Job job;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t next_job = PTHREAD_COND_INITIALIZER, finished = PTHREAD_COND_INITIALIZER;

static void rows(Worker *w) {
    const U first = job.rows * w->id / worker_count;
    const U end = job.rows * (w->id+1) / worker_count;
    const uint8_t *data = model + job.matrix.offset + first * job.stride;
    for (U row = first; row < end; row++, data += job.stride)
        job.y[row] = row_dot(job.x, data, job.matrix.type, job.cols, packed, w->scratch);
}

static void *worker_main(void *arg) {
    U previous = 0;
    pthread_mutex_lock(&lock);
    for (;;) {
        while (previous == epoch && !shutdown_requested) pthread_cond_wait(&next_job, &lock);
        if (shutdown_requested) break;
        previous = epoch;
        pthread_mutex_unlock(&lock);
        rows(arg);
        pthread_mutex_lock(&lock);
        if (--waiting == 0) pthread_cond_signal(&finished);
    }
    pthread_mutex_unlock(&lock);
    return NULL;
}

static void gemv(float *y, Ref matrix, const float *x, U cols, U count) {
    size_t stride = checked(matrix, cols, count);
    pack_input(packed, x, matrix.type, cols);
    job = (Job){x, y, matrix, stride, count, cols};
    if (worker_count == 1) { rows(workers); return; }
    pthread_mutex_lock(&lock);
    waiting = worker_count - 1;
    epoch++;
    pthread_cond_broadcast(&next_job);
    pthread_mutex_unlock(&lock);
    rows(workers);
    pthread_mutex_lock(&lock);
    while (waiting) pthread_cond_wait(&finished, &lock);
    pthread_mutex_unlock(&lock);
}

static void rotary(float *data, U count, Ref gain) {
    U d = cfg.dim;
    if (gain.present) fetch(gains, gain, d);
    for (U i = 0; i < count; i++, data += d) {
        if (gain.present) rms(data, data, gains, d);
        for (U j = 0; j < d/2; j++) {
            float a = data[j], b = data[j + d/2];
            data[j] = a * cosine[j] - b * sine[j];
            data[j + d/2] = a * sine[j] + b * cosine[j];
        }
    }
}

static void attend(U pos, float *keys, float *values) {
    const U d = cfg.dim, group = cfg.heads / cfg.kv;
    const float inv = 1.0f / sqrtf((float)d);
    for (U head = 0; head < cfg.heads; head++) {
        const float *query = q + head*d;
        float peak = -INFINITY;
        for (U t = 0; t <= pos; t++) {
            const float *key = keys + ((size_t)t * cfg.kv + head/group) * d;
            float score = dot32(query, key, d) * inv;
            scores[t] = score;
            if (score > peak) peak = score;
        }
        float denominator = 0;
        for (U t = 0; t <= pos; t++) {
            scores[t] = expf(scores[t] - peak);
            denominator += scores[t];
        }
        float *result = heads + head*d;
        memset(result, 0, d * sizeof(float));
        for (U t = 0; t <= pos; t++) {
            const float *value = values + ((size_t)t * cfg.kv + head/group) * d;
            axpy(result, value, d, scores[t] / denominator);
        }
    }
}

static void forward(U id, U pos, int final) {
    const U h = cfg.width, f = cfg.hidden, qdim = cfg.heads * cfg.dim, kv = cfg.kv * cfg.dim;
    if (id >= cfg.vocab || pos >= cfg.context) fail("token or position outside range");
    size_t stride = checked(embed, h, cfg.vocab);
    unpack(state, model + embed.offset + id * stride, embed.type, h);
    for (U j = 0; j < cfg.dim/2; j++) {
        const double angle = pos * pow((double)cfg.theta, -2.0 * j / cfg.dim);
        cosine[j] = (float)cos(angle);
        sine[j] = (float)sin(angle);
    }
    for (U layer = 0; layer < cfg.depth; layer++) {
        const Layer *w = &layers[layer];
        size_t base = (size_t)layer * cfg.context * kv;
        float *key = k_cache + base + (size_t)pos * kv;
        float *value = v_cache + base + (size_t)pos * kv;
        fetch(gains, w->norm, h);
        rms(input, state, gains, h);
        gemv(q, w->q, input, h, qdim);
        gemv(key, w->k, input, h, kv);
        gemv(value, w->v, input, h, kv);
        add_bias(q, w->qb, qdim);
        add_bias(key, w->kb, kv);
        add_bias(value, w->vb, kv);
        rotary(q, cfg.heads, w->qnorm);
        rotary(key, cfg.kv, w->knorm);
        attend(pos, k_cache + base, v_cache + base);
        gemv(delta, w->output, heads, qdim, h);
        axpy(state, delta, h, 1);
        fetch(gains, w->ff_norm, h);
        rms(input, state, gains, h);
        gemv(gate, w->gate, input, h, f);
        gemv(up, w->up, input, h, f);
        for (U i = 0; i < f; i++) gate[i] = gate[i] * up[i] / (1 + expf(-gate[i]));
        gemv(delta, w->down, gate, f, h);
        axpy(state, delta, h, 1);
    }
    if (final) {
        fetch(gains, norm, h);
        rms(input, state, gains, h);
        if (final == 1) gemv(logits, readout, input, h, cfg.vocab);
    }
}

static void start(const char *path) {
    int fd = open(path, O_RDONLY);
    struct stat st;
    if (fd < 0 || fstat(fd, &st) || st.st_size <= 0) fail("cannot read model");
    model_size = st.st_size;
    model = mmap(NULL, model_size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);
    if (model == MAP_FAILED) fail("cannot map model");
    read_bytes(&cfg, sizeof(cfg));
    if (memcmp(cfg.magic, "AKQ1", 4) || !cfg.depth || cfg.depth > 256 ||
        !cfg.width || cfg.width > 65536 || !cfg.hidden || cfg.hidden > 262144 ||
        !cfg.heads || cfg.heads > 512 || !cfg.kv || cfg.heads % cfg.kv ||
        !cfg.dim || cfg.dim > 1024 || cfg.dim % 2 || !cfg.context || cfg.context > 1048576 ||
        !cfg.vocab || cfg.vocab > 1048576 || cfg.epsilon <= 0 || cfg.theta <= 0)
        fail("invalid model dimensions");
    read_bytes(&embed, sizeof(embed));
    read_bytes(&norm, sizeof(norm));
    read_bytes(&readout, sizeof(readout));
    layers = array(cfg.depth, sizeof(Layer));
    read_bytes(layers, cfg.depth * sizeof(Layer));
    const U qdim = cfg.heads * cfg.dim;
    const U inner = qdim > cfg.hidden ? qdim : cfg.hidden;
    const U limit = inner > cfg.width ? inner : cfg.width;
    const size_t cache = (size_t)cfg.depth * cfg.context * cfg.kv * cfg.dim;
    state = vector(cfg.width);
    input = vector(cfg.width);
    delta = vector(cfg.width);
    gains = vector(limit);
    scores = vector(cfg.context);
    cosine = vector(cfg.dim / 2);
    sine = vector(cfg.dim / 2);
    k_cache = vector(cache);
    v_cache = vector(cache);
    q = vector(qdim);
    heads = vector(qdim);
    gate = vector(cfg.hidden);
    up = vector(cfg.hidden);
    logits = vector(cfg.vocab);
    packed.codes = array(limit, sizeof(int8_t));
    packed.scale = vector(limit/32 + 1);
    packed.sums = array(limit/32 + 1, sizeof(int));
    workers = array(worker_count, sizeof(Worker));
    for (U i = 0; i < worker_count; i++) {
        workers[i].id = i;
        workers[i].scratch = vector(limit);
        if (i && pthread_create(&workers[i].thread, NULL, worker_main, &workers[i]))
            fail("cannot start worker");
    }
}

/* Supervised linear head. The same SIMD dot products and scaled updates
   support fitting a private classifier without altering any GGUF weights. */
static int train_head(void) {
    U shape[4];
    read_bytes(shape, sizeof(shape));
    U examples=shape[0], width=shape[1], classes=shape[2], epochs=shape[3];
    if (!examples || examples>100000 || !width || width>65536 ||
        !classes || classes>4096 || !epochs || epochs>10000) fail("invalid training dimensions");
    float *x = vector((size_t)examples*width);
    U *labels = array(examples, sizeof(U));
    float *weights = vector((size_t)classes*width);
    float *probs = vector(classes);
    read_bytes(x, (size_t)examples*width*sizeof(float));
    read_bytes(labels, examples*sizeof(U));
    for (U epoch_id=0; epoch_id<epochs; epoch_id++) {
        float rate = 0.8f / sqrtf(1 + 0.03f * epoch_id);
        for (U i=0; i<examples; i++) {
            if (labels[i]>=classes) fail("invalid class");
            const float *features = x + (size_t)i*width;
            float best = -INFINITY, sum = 0;
            for (U c=0; c<classes; c++) {
                probs[c] = dot32(features, weights+(size_t)c*width, width);
                if (probs[c]>best) best=probs[c];
            }
            for (U c=0; c<classes; c++) {
                probs[c] = expf(probs[c]-best);
                sum += probs[c];
            }
            for (U c=0; c<classes; c++)
                axpy(weights+(size_t)c*width, features, width, rate*((c==labels[i])-probs[c]/sum));
        }
    }
    size_t count = (size_t)classes*width;
    return fwrite(weights,sizeof(float),count,stdout)==count ? 0 : 1;
}

int main(int argc, char **argv) {
    if (argc==2 && !strcmp(argv[1], "--fit")) return train_head();
    if (argc != 3) fail("expected model.gguf and worker count");
    worker_count = (U)strtoul(argv[2], NULL, 10);
    if (worker_count < 1 || worker_count > 64) fail("workers must be in 1..64");
    start(argv[1]);
    U retained = 0, command[2];
    while (fread(command, sizeof(command), 1, stdin) == 1) {
        U pos = command[0], count = command[1] & 0x7fffffff;
        int embedding = command[1] >> 31;
        if (pos > retained || count == 0 || count > cfg.context - pos) fail("invalid prefix");
        for (U t = 0; t < count; t++) {
            U id;
            read_bytes(&id, sizeof(id));
            forward(id, pos + t, t + 1 == count ? (embedding ? 2 : 1) : 0);
        }
        retained = pos + count;
        U size = embedding ? cfg.width : cfg.vocab;
        if (fwrite(embedding ? input : logits, sizeof(float), size, stdout) != size || fflush(stdout))
            fail("cannot return logits");
    }
    pthread_mutex_lock(&lock);
    shutdown_requested = 1;
    pthread_cond_broadcast(&next_job);
    pthread_mutex_unlock(&lock);
    for (U i = 1; i < worker_count; i++) pthread_join(workers[i].thread, NULL);
    munmap((void *)model, model_size);
    return 0;
}
