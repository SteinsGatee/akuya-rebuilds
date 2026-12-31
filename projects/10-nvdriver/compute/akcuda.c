// SPDX-License-Identifier: GPL-2.0
#define _POSIX_C_SOURCE 200809L
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>
#include <time.h>
#ifdef AK_METAL
#include "metal.h"
#endif
#include "ptx.h"
#include "../queue.inc"

struct ak_stream { struct ak_stream *next; };
struct ak_event {
    CUevent next;
    unsigned pending, registered, flags;
    struct timespec stamp;
};
struct ak_context {
    int fd;
    struct ak_queue memory;
    CUmodule modules;
    CUstream streams;
    CUevent events, markers[AK_DEPTH];
    void *metal;
    struct dispatch jobs[AK_DEPTH];
    unsigned pending;
};
static _Thread_local CUcontext active;
static _Thread_local int initialized, use_queue;
#ifdef AK_METAL
static _Thread_local int use_metal;
static _Thread_local char metal_name[256];
#endif

static CUresult issue(struct ak_request *request) {
    if (!active) return CUDA_ERROR_INVALID_CONTEXT;
    int status = active->fd < 0 ? ak_execute(&active->memory, request)
                 : ioctl(active->fd, AK_IO, request) < 0 ? -errno : 0;
    switch (status) {
    case 0: return CUDA_SUCCESS;
    case -ENOMEM: case -ENOSPC: return CUDA_ERROR_OUT_OF_MEMORY;
    case -EAGAIN: return CUDA_ERROR_LAUNCH_OUT_OF_RESOURCES;
    case -EINVAL: case -EFAULT: return CUDA_ERROR_INVALID_VALUE;
    default: return CUDA_ERROR_UNKNOWN;
    }
}

static CUresult command(unsigned op, uint64_t dst, uint64_t src, const void *host,
                        size_t bytes, unsigned value) {
    if (bytes>UINT32_MAX) return CUDA_ERROR_INVALID_VALUE;
    struct ak_request req = {
        .cmd={.op=op, .dest=dst, .source=src, .bytes=(ak_u32)bytes, .factor=value},
        .host=(uintptr_t)host,
    };
    return issue(&req);
}

CUresult ak_read32(uint64_t addr, uint32_t *word) {
    if (addr&3) return CUDA_ERROR_ILLEGAL_ADDRESS;
    return command(AK_DOWNLOAD,0,addr,word,4,0);
}

CUresult ak_write32(uint64_t addr, uint32_t word) {
    if (addr&3) return CUDA_ERROR_ILLEGAL_ADDRESS;
    return command(AK_UPLOAD,addr,0,&word,4,0);
}

CUresult akUseDeviceQueue(void) {
    if (active) return CUDA_ERROR_INVALID_CONTEXT;
#ifdef AK_METAL
    use_metal = 0;
#endif
    use_queue = 1;
    return CUDA_SUCCESS;
}

CUresult akUseMetal(void) {
#ifdef AK_METAL
    if (active) return CUDA_ERROR_INVALID_CONTEXT;
    CUresult status=metal_probe(metal_name,sizeof(metal_name));
    if (status) return status;
    use_metal=1;
    use_queue=0;
    return CUDA_SUCCESS;
#else
    return CUDA_ERROR_NOT_SUPPORTED;
#endif
}

CUresult akGetMetalStats(AKMetalStats *out) {
    if (!active || !active->metal) return CUDA_ERROR_INVALID_CONTEXT;
    if (!out) return CUDA_ERROR_INVALID_VALUE;
#ifdef AK_METAL
    metal_stats(active->metal,out);
    return CUDA_SUCCESS;
#else
    return CUDA_ERROR_NOT_SUPPORTED;
#endif
}

CUresult akMetalBlitTest(size_t bytes,unsigned copies,double *milliseconds) {
#ifdef AK_METAL
    if (!active || !active->metal) return CUDA_ERROR_INVALID_CONTEXT;
    CUresult status=cuCtxSynchronize();
    return status ? status : metal_blit(active->metal,bytes,copies,milliseconds);
#else
    (void)bytes; (void)copies; (void)milliseconds;
    return CUDA_ERROR_NOT_SUPPORTED;
#endif
}

CUresult cuInit(unsigned flags) {
    if (flags) return CUDA_ERROR_INVALID_VALUE;
    initialized = 1;
    return CUDA_SUCCESS;
}

CUresult cuDeviceGetCount(int *count) {
    if (!initialized) return CUDA_ERROR_NOT_INITIALIZED;
    if (!count) return CUDA_ERROR_INVALID_VALUE;
    *count = 1;
    return CUDA_SUCCESS;
}

CUresult cuDeviceGet(CUdevice *dev, int ordinal) {
    if (!initialized) return CUDA_ERROR_NOT_INITIALIZED;
    if (!dev) return CUDA_ERROR_INVALID_VALUE;
    if (ordinal != 0) return CUDA_ERROR_INVALID_DEVICE;
    *dev = 0;
    return CUDA_SUCCESS;
}

CUresult cuDeviceGetName(char *name, int bytes, CUdevice dev) {
    if (!initialized) return CUDA_ERROR_NOT_INITIALIZED;
    if (dev) return CUDA_ERROR_INVALID_DEVICE;
    if (!name || bytes<1) return CUDA_ERROR_INVALID_VALUE;
#ifdef AK_METAL
    if (use_metal) {
        snprintf(name,(size_t)bytes,"%s",metal_name);
        return CUDA_SUCCESS;
    }
#endif
    snprintf(name,(size_t)bytes,"Akuya PTX CPU · %s", use_queue ? "/dev/akgpu" : "local memory");
    return CUDA_SUCCESS;
}

CUresult cuDeviceTotalMem_v2(size_t *bytes, CUdevice dev) {
    if (!initialized) return CUDA_ERROR_NOT_INITIALIZED;
    if (dev) return CUDA_ERROR_INVALID_DEVICE;
    if (!bytes) return CUDA_ERROR_INVALID_VALUE;
    *bytes = AK_CAPACITY;
    return CUDA_SUCCESS;
}

CUresult cuCtxCreate_v2(CUcontext *context, unsigned flags, CUdevice dev) {
    if (!initialized) return CUDA_ERROR_NOT_INITIALIZED;
    if (dev) return CUDA_ERROR_INVALID_DEVICE;
    if (active) return CUDA_ERROR_INVALID_CONTEXT;
    if (!context || flags) return CUDA_ERROR_INVALID_VALUE;
    int fd=-1;
    if (use_queue && (fd=open("/dev/akgpu",O_RDWR|O_CLOEXEC))<0) return CUDA_ERROR_NO_DEVICE;
    active = calloc(1,sizeof(*active));
    if (!active) {
        if (fd>=0) close(fd);
        return CUDA_ERROR_OUT_OF_MEMORY;
    }
    active->fd=fd;
#ifdef AK_METAL
    if (use_metal && !(active->metal=metal_create())) {
        free(active);
        active=NULL;
        return CUDA_ERROR_OUT_OF_MEMORY;
    }
#endif
    *context=active;
    return CUDA_SUCCESS;
}

static CUresult run_batch(unsigned start, unsigned end) {
#ifdef AK_METAL
    if (active->metal) {
        struct ak_view views[AK_SLOTS];
        for (unsigned i=0;i<AK_SLOTS;i++) {
            struct allocation a=active->memory.slots[i];
            views[i]=(struct ak_view){a.data,a.size,a.id};
        }
        return metal_submit(active->metal,active->jobs+start,end-start,views);
    }
#endif
    for (unsigned i=start; i<end; i++) {
        CUresult status=ptx_execute(&active->jobs[i]);
        if (status) return status;
    }
    return CUDA_SUCCESS;
}

CUresult cuCtxSynchronize(void) {
    if (!active) return CUDA_ERROR_INVALID_CONTEXT;
    CUresult status=command(AK_SYNC,0,0,NULL,0,0);
    unsigned count=active->pending;
    active->pending=0;
    for (unsigned i=0; i<count;) {
        CUevent event=active->markers[i];
        if (event) {
            event->pending--;
            event->registered=!status;
            if (!status) clock_gettime(CLOCK_MONOTONIC,&event->stamp);
            active->markers[i++]=NULL;
        } else {
            unsigned start=i++;
            while (i<count && !active->markers[i]) i++;
            if (!status) status=run_batch(start,i);
        }
    }
    return status;
}

static void free_module(CUmodule module) {
#ifdef AK_METAL
    metal_unload(module);
#endif
    free(module);
}

CUresult cuCtxDestroy_v2(CUcontext context) {
    if (!active || active!=context) return CUDA_ERROR_INVALID_CONTEXT;
    CUresult status=cuCtxSynchronize();
    while (active->modules) {
        CUmodule next=active->modules->next;
        free_module(active->modules);
        active->modules=next;
    }
    while (active->streams) {
        CUstream next=active->streams->next;
        free(active->streams);
        active->streams=next;
    }
    while (active->events) {
        CUevent next=active->events->next;
        free(active->events);
        active->events=next;
    }
#ifdef AK_METAL
    metal_destroy(active->metal);
#endif
    if (active->fd>=0) close(active->fd);
    else ak_dispose(&active->memory);
    free(active);
    active=NULL;
    return status;
}

CUresult cuMemAlloc_v2(CUdeviceptr *address, size_t bytes) {
    if (!address || !bytes || bytes>UINT32_MAX) return CUDA_ERROR_INVALID_VALUE;
    struct ak_request request = {.cmd={.op=AK_ALLOC, .bytes=(ak_u32)bytes}};
    CUresult status=issue(&request);
    if (!status) *address=request.cmd.dest;
    return status;
}

CUresult cuMemGetInfo_v2(size_t *available, size_t *total) {
    if (!available || !total) return CUDA_ERROR_INVALID_VALUE;
    struct ak_request request = {.cmd={.op=AK_STATS}};
    CUresult status=issue(&request);
    if (!status) {
        *available=AK_CAPACITY-request.live_bytes;
        *total=AK_CAPACITY;
    }
    return status;
}

CUresult cuMemFree_v2(CUdeviceptr address) {
    CUresult status=cuCtxSynchronize();
    return status ? status : command(AK_RELEASE,address,0,NULL,0,0);
}
CUresult cuMemcpyHtoD_v2(CUdeviceptr dst, const void *src, size_t bytes) {
    CUresult status=cuCtxSynchronize();
    return status ? status : command(AK_UPLOAD,dst,0,src,bytes,0);
}
CUresult cuMemcpyDtoH_v2(void *dst, CUdeviceptr src, size_t bytes) {
    CUresult status=cuCtxSynchronize();
    return status ? status : command(AK_DOWNLOAD,0,src,dst,bytes,0);
}
CUresult cuMemcpyDtoD_v2(CUdeviceptr dst, CUdeviceptr src, size_t bytes) {
    CUresult status=cuCtxSynchronize();
    return status ? status : command(AK_COPY,dst,src,NULL,bytes,0);
}
CUresult cuMemsetD32_v2(CUdeviceptr dst, unsigned value, size_t count) {
    if (count > UINT32_MAX/4) return CUDA_ERROR_INVALID_VALUE;
    CUresult status=cuCtxSynchronize();
    return status ? status : command(AK_FILL32,dst,0,NULL,4*count,value);
}

static int loaded(CUmodule module) {
    if (!active || !module) return 0;
    for (CUmodule p=active->modules; p; p=p->next) if (p==module) return 1;
    return 0;
}

CUresult cuModuleLoadData(CUmodule *module, const void *ptx) {
    if (!active) return CUDA_ERROR_INVALID_CONTEXT;
    if (!module || !ptx) return CUDA_ERROR_INVALID_VALUE;
    CUmodule item=calloc(1,sizeof(*item));
    if (!item) return CUDA_ERROR_OUT_OF_MEMORY;
    CUresult status=ptx_parse(item,ptx);
#ifdef AK_METAL
    if (!status && active->metal) status=metal_compile(active->metal,item);
#endif
    if (status) { free(item); return status; }
    item->next=active->modules;
    active->modules=item;
    *module=item;
    return CUDA_SUCCESS;
}

CUresult cuModuleGetFunction(CUfunction *fn, CUmodule module, const char *name) {
    if (!loaded(module)) return CUDA_ERROR_INVALID_HANDLE;
    if (!fn || !name) return CUDA_ERROR_INVALID_VALUE;
    if (strcmp(name,module->name)) return CUDA_ERROR_NOT_FOUND;
    *fn=module;
    return CUDA_SUCCESS;
}

CUresult cuModuleUnload(CUmodule module) {
    if (!loaded(module)) return CUDA_ERROR_INVALID_HANDLE;
    CUresult status=cuCtxSynchronize();
    CUmodule *item=&active->modules;
    while (*item!=module) item=&(*item)->next;
    *item=module->next;
    free_module(module);
    return status;
}

static int stream_valid(CUstream stream) {
    if (!active) return 0;
    for (CUstream p=active->streams; p; p=p->next) if (p==stream) return 1;
    return stream==NULL;
}

CUresult cuStreamCreate(CUstream *stream, unsigned flags) {
    if (!active) return CUDA_ERROR_INVALID_CONTEXT;
    if (!stream || flags>1) return CUDA_ERROR_INVALID_VALUE;
    CUstream item=calloc(1,sizeof(*item));
    if (!item) return CUDA_ERROR_OUT_OF_MEMORY;
    item->next=active->streams;
    active->streams=item;
    *stream=item;
    return CUDA_SUCCESS;
}

CUresult cuStreamSynchronize(CUstream stream) {
    if (!stream_valid(stream)) return CUDA_ERROR_INVALID_HANDLE;
    return cuCtxSynchronize();  /* all streams share an ordered CPU queue */
}

CUresult cuStreamDestroy_v2(CUstream stream) {
    if (!stream || !stream_valid(stream)) return CUDA_ERROR_INVALID_HANDLE;
    CUresult status=cuCtxSynchronize();
    CUstream *item=&active->streams;
    while (*item!=stream) item=&(*item)->next;
    *item=stream->next;
    free(stream);
    return status;
}

CUresult cuLaunchKernel(CUfunction fn, unsigned gx, unsigned gy, unsigned gz,
                        unsigned bx, unsigned by, unsigned bz, unsigned shared,
                        CUstream stream, void **arguments, void **extra) {
    if (!loaded(fn) || !stream_valid(stream)) return CUDA_ERROR_INVALID_HANDLE;
    if (shared || extra) return CUDA_ERROR_NOT_SUPPORTED;
    if (!bx || !by || !bz || bx>1024 || by>1024 || bz>64 || bx*by*bz>1024 ||
        !gx || !gy || !gz || gx>1048576 || gy>65535 || gz>65535 ||
        (uint64_t)gx*gy*gz*bx*by*bz>1048576) return CUDA_ERROR_INVALID_VALUE;
    if (active->pending==AK_DEPTH) return CUDA_ERROR_LAUNCH_OUT_OF_RESOURCES;
    struct dispatch *job=&active->jobs[active->pending];
    *job=(struct dispatch){.fn=fn,.grid={gx,gy,gz},.block={bx,by,bz}};
    for (unsigned i=0; i<fn->nparams; i++) {
        if (!arguments || !arguments[i]) return CUDA_ERROR_INVALID_VALUE;
        memcpy(&job->args[i],arguments[i],fn->sizes[i]);
    }
    active->pending++;
    return CUDA_SUCCESS;
}

static int event_valid(CUevent event) {
    if (!active || !event) return 0;
    for (CUevent p=active->events; p; p=p->next) if (p==event) return 1;
    return 0;
}

CUresult cuEventCreate(CUevent *event, unsigned flags) {
    if (!active) return CUDA_ERROR_INVALID_CONTEXT;
    if (!event || (flags & ~2u)) return CUDA_ERROR_INVALID_VALUE;
    CUevent item=calloc(1,sizeof(*item));
    if (!item) return CUDA_ERROR_OUT_OF_MEMORY;
    item->flags=flags;
    item->next=active->events;
    active->events=item;
    *event=item;
    return CUDA_SUCCESS;
}

CUresult cuEventRecord(CUevent event, CUstream stream) {
    if (!event_valid(event) || !stream_valid(stream)) return CUDA_ERROR_INVALID_HANDLE;
    if (active->pending>=AK_DEPTH) return CUDA_ERROR_LAUNCH_OUT_OF_RESOURCES;
    active->markers[active->pending++]=event;
    event->pending++;
    return CUDA_SUCCESS;
}

CUresult cuEventQuery(CUevent event) {
    if (!event_valid(event)) return CUDA_ERROR_INVALID_HANDLE;
    return event->pending ? CUDA_ERROR_NOT_READY : CUDA_SUCCESS;
}

CUresult cuEventSynchronize(CUevent event) {
    if (!event_valid(event)) return CUDA_ERROR_INVALID_HANDLE;
    return event->pending ? cuCtxSynchronize() : CUDA_SUCCESS;
}

CUresult cuEventElapsedTime(float *ms, CUevent start, CUevent end) {
    if (!ms) return CUDA_ERROR_INVALID_VALUE;
    if (!event_valid(start) || !event_valid(end) || start->flags || end->flags)
        return CUDA_ERROR_INVALID_HANDLE;
    if (start->pending || end->pending) return CUDA_ERROR_NOT_READY;
    if (!start->registered || !end->registered) return CUDA_ERROR_INVALID_HANDLE;
    *ms=(float)((end->stamp.tv_sec-start->stamp.tv_sec)*1000.0 +
                (end->stamp.tv_nsec-start->stamp.tv_nsec)/1e6);
    return CUDA_SUCCESS;
}

CUresult cuEventDestroy_v2(CUevent event) {
    if (!event_valid(event)) return CUDA_ERROR_INVALID_HANDLE;
    CUresult status=cuEventSynchronize(event);
    CUevent *p=&active->events;
    while (*p!=event) p=&(*p)->next;
    *p=event->next;
    free(event);
    return status;
}
