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
static void fail(const char *text) {
    fprintf(stderr, "qengine: %s\n", text);
    exit(1);
}

static void *array(size_t count, size_t width) {
    void *data = calloc(count, width);
    if (!data) fail("allocation failed");
    return data;
}

#include "decoder.h"

static void read_bytes(void *dest, size_t bytes) {
    if (fread(dest, 1, bytes, stdin) != bytes) fail("truncated command");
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

static void start(const char *path) {
    int fd = open(path, O_RDONLY);
    struct stat st;
    if (fd < 0 || fstat(fd, &st) || st.st_size <= 0) fail("cannot read model");
    model_size = st.st_size;
    model = mmap(NULL, model_size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);
    if (model == MAP_FAILED) fail("cannot map model");
    read_bytes(&cfg, sizeof(cfg));
    validate_config();
    read_bytes(&embed, sizeof(embed));
    read_bytes(&norm, sizeof(norm));
    read_bytes(&readout, sizeof(readout));
    layers = array(cfg.depth, sizeof(Layer));
    read_bytes(layers, cfg.depth * sizeof(Layer));
    const U limit = allocate_buffers();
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
