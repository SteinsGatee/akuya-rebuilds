// SPDX-License-Identifier: GPL-2.0
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>
#include <assert.h>
#include "akcuda.h"
#include "../queue.inc"

static int fd=-1;
static struct ak_queue queue;
static struct ak_request request;

static int submit(unsigned op, ak_u64 dst, ak_u64 src, ak_u64 b, unsigned bytes, unsigned factor) {
    request.cmd=(struct ak_command){.op=op,.dest=dst,.source=src,.other=b,.bytes=bytes,.factor=factor};
    if (fd>=0) return ioctl(fd,AK_IO,&request) ? -errno : 0;
    return ak_execute(&queue,&request);
}

static void ring_test(void) {
    enum { N=257, BYTES=4*N };
    unsigned words[N];
    assert(submit(AK_ALLOC,0,0,0,AK_CAPACITY+1,0)==-ENOMEM);
    assert(submit(AK_ALLOC,0,0,0,BYTES,0)==0);
    ak_u64 a=request.cmd.dest;
    assert(submit(AK_ALLOC,0,0,0,BYTES,0)==0);
    ak_u64 b=request.cmd.dest;
    assert(submit(AK_ALLOC,0,0,0,BYTES,0)==0);
    ak_u64 c=request.cmd.dest;
    assert(request.live_bytes==3*BYTES);
    assert(submit(AK_FILL32,a,0,0,BYTES,7)==0);
    assert(submit(AK_FILL32,b,0,0,BYTES,11)==0);
    assert(submit(AK_MADD32,c,a,b,BYTES,3)==0);
    assert(request.submitted==3 && request.completed==0 && request.queued==3);
    assert(submit(AK_COPY,c+4,b,0,BYTES,0)==-EINVAL);
    assert(submit(AK_FILL32,c+1,0,0,4,0)==-EINVAL);
    assert(submit(AK_SYNC,0,0,0,0,0)==0);
    assert(request.completed==3 && request.queued==0);
    request.host=(uintptr_t)words;
    assert(submit(AK_DOWNLOAD,0,c,0,BYTES,0)==0);
    for (int i=0;i<N;i++) assert(words[i]==32);
    for (unsigned i=0; i<AK_DEPTH; i++) assert(submit(AK_ADD32,c,c,b,BYTES,0)==0);
    assert(submit(AK_ADD32,c,c,b,BYTES,0)==-EAGAIN);
    assert(submit(AK_DOWNLOAD,0,c,0,BYTES,0)==0);
    for (int i=0;i<N;i++) assert(words[i]==32+AK_DEPTH*11);
    if (fd>=0) {
        int other=open("/dev/akgpu",O_RDWR);
        assert(other>=0);
        assert(ioctl(other,AK_IO,&request)<0 && errno==EINVAL);
        close(other);
    }
    assert(submit(AK_RELEASE,a,0,0,0,0)==0);
    assert(submit(AK_RELEASE,a,0,0,0,0)==-EINVAL);
    assert(submit(AK_RELEASE,b,0,0,0,0)==0);
    assert(submit(AK_RELEASE,c,0,0,0,0)==0 && request.live_bytes==0);
    assert(submit(AK_DOWNLOAD,0,c,0,4,0)==-EINVAL);
    ak_dispose(&queue);
    puts("ok  command FIFO, fences, partial offsets, bounds, pressure, handles, release");
}

static void ptx_test(void) {
    assert(cuDeviceGetCount(NULL)==CUDA_ERROR_NOT_INITIALIZED);
    assert(cuInit(0)==0);
    CUcontext ctx;
    CUdeviceptr ptr;
    CUmodule mod;
    CUfunction fn;
    assert(cuCtxCreate_v2(&ctx,0,0)==0);
    assert(cuMemAlloc_v2(&ptr,8)==0);
    assert(cuMemsetD32_v2(ptr,17,2)==0);
    assert(cuMemsetD32_v2(ptr+4,18,2)==CUDA_ERROR_INVALID_VALUE);
    assert(cuModuleLoadData(&mod,".entry test(){bar.sync 0; ret;}")==CUDA_ERROR_INVALID_PTX);
    assert(cuModuleLoadData(&mod,".entry test(){bra missing; ret;}")==CUDA_ERROR_INVALID_PTX);
    const char *ptx=".entry inc(.param .u64 p){ld.param.u64 %a,[p];"
        "ld.global.u32 %b,[%a];add.u32 %b,%b,5;st.global.u32 [%a],%b;ret;}";
    assert(cuModuleLoadData(&mod,ptx)==0);
    assert(cuModuleGetFunction(&fn,mod,"unknown")==CUDA_ERROR_NOT_FOUND);
    assert(cuModuleGetFunction(&fn,mod,"inc")==0);
    CUdeviceptr dest=ptr+4;
    void *args[]={&dest};
    assert(cuLaunchKernel(fn,1,1,1,1,1,1,0,NULL,args,NULL)==0);
    dest=ptr+8;
    assert(cuCtxSynchronize()==0);
    unsigned out[2];
    assert(cuMemcpyDtoH_v2(out,ptr,8)==0 && out[0]==17 && out[1]==22);
    assert(cuLaunchKernel(fn,1,1,1,1,1,1,0,NULL,args,NULL)==0);
    assert(cuCtxSynchronize()==CUDA_ERROR_ILLEGAL_ADDRESS);
    assert(cuModuleUnload(mod)==0);
    assert(cuMemFree_v2(ptr)==0);
    assert(cuCtxDestroy_v2(ctx)==0);
    puts("ok  ABI errors, PTX validation, argument capture, deferred execution, device pointers");
}

int main(int argc, char **argv) {
    if (argc==2 && !strcmp(argv[1],"--module")) {
        fd=open("/dev/akgpu",O_RDWR);
        if (fd<0) { perror("/dev/akgpu"); return 1; }
        assert(akUseDeviceQueue()==0);
    }
    ring_test();
    ptx_test();
    if (fd>=0) close(fd);
    return 0;
}
