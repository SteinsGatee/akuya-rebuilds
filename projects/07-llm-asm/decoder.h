/* Shared CPU decoder. Both the native process and the Multiboot kernel
   supply memory, error reporting and a GEMV schedule. No host IO here. */
#ifndef AK_DECODER_H
#define AK_DECODER_H
#include "quant.h"

#ifndef AK_FREESTANDING
/* The guest evaluates exp in x87 extended precision before storing FP32.
   Use a wider intermediate here too, then round once at the same boundary. */
static inline float ak_exp(float x) { return (float)exp((double)x); }
#endif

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

static void gemv(float *y, Ref matrix, const float *x, U cols, U count);

static void validate_config(void) {
    if (memcmp(cfg.magic, "AKQ1", 4) || !cfg.depth || cfg.depth > 256 ||
        !cfg.width || cfg.width > 65536 || !cfg.hidden || cfg.hidden > 262144 ||
        !cfg.heads || cfg.heads > 512 || !cfg.kv || cfg.heads % cfg.kv ||
        !cfg.dim || cfg.dim > 1024 || cfg.dim % 2 || !cfg.context || cfg.context > 1048576 ||
        !cfg.vocab || cfg.vocab > 1048576 || cfg.epsilon <= 0 || cfg.theta <= 0)
        fail("invalid model dimensions");
}

static float *vector(size_t count) { return array(count, sizeof(float)); }

static U allocate_buffers(void) {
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
    return limit;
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
            scores[t] = ak_exp(scores[t] - peak);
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
        for (U i = 0; i < f; i++) gate[i] = gate[i] * up[i] / (1 + ak_exp(-gate[i]));
        gemv(delta, w->down, gate, f, h);
        axpy(state, delta, h, 1);
    }
    if (final) {
        fetch(gains, norm, h);
        rms(input, state, gains, h);
        if (final == 1) gemv(logits, readout, input, h, cfg.vocab);
    }
}

#endif
