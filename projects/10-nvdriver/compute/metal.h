#ifndef AK_METAL_H
#define AK_METAL_H
#include "ptx.h"
#include "../queue.h"

struct ak_view {
    void *data;
    uint32_t bytes, id;
};

CUresult metal_probe(char *name, size_t capacity);
void *metal_create(void);
void metal_destroy(void *session);
CUresult metal_compile(void *session, CUmodule module);
void metal_unload(CUmodule module);
CUresult metal_submit(void *session, const struct dispatch *jobs, unsigned count,
                      const struct ak_view *views);
void metal_stats(void *session, AKMetalStats *out);
CUresult metal_blit(void *session, size_t bytes, unsigned copies, double *milliseconds);
#endif
