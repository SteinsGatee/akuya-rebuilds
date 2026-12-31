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

/* Both modules export the same symbol but perform different arithmetic.
   A backend dispatching by entry name instead of the parsed IR would fail. */
static void batch_test(int metal) {
    static const char *source[] = {
        ".entry map(.param .u64 p, .param .u32 scale){"
        "ld.param.u64 %a,[p]; ld.param.u32 %s,[scale];"
        "mad.lo.u32 %i,%ctaid.x,%ntid.x,%tid.x; mad.lo.u32 %i,%ctaid.z,16,%i;"
        "setp.lt.u32 %inside,%i,31; @!%inside ret;"
        "mul.wide.u32 %off,%i,4; add.u64 %a,%a,%off; ld.global.u32 %v,[%a];"
        "mad.lo.u32 %v,%v,%s,%i; st.global.u32 [%a],%v; ret;}",
        ".entry map(.param .u64 p, .param .u32 step){"
        "ld.param.u64 %a,[p]; ld.param.u32 %s,[step];"
        "mad.lo.u32 %i,%ctaid.x,%ntid.x,%tid.x; mad.lo.u32 %i,%ctaid.z,16,%i;"
        "setp.ge.u32 %outside,%i,31; @%outside ret;"
        "mul.wide.u32 %off,%i,4; add.u64 %a,%a,%off; ld.global.u32 %v,[%a];"
        "add.u32 %v,%v,%s; st.global.u32 [%a],%v; ret;}"
    };
    CUcontext ctx;
    CUdeviceptr ptr;
    CUstream stream;
    CUmodule modules[2];
    CUfunction fn[2];
    CUevent start, end, marker;
    float elapsed;
    assert(cuCtxCreate_v2(&ctx,0,0)==0);
    assert(cuMemAlloc_v2(&ptr,33*4)==0);
    assert(cuMemsetD32_v2(ptr,7,33)==0);
    for (int i=0;i<2;i++) {
        assert(cuModuleLoadData(&modules[i],source[i])==0);
        assert(cuModuleGetFunction(&fn[i],modules[i],"map")==0);
    }
    assert(cuStreamCreate(&stream,0)==0);
    assert(cuEventCreate(&start,0)==0);
    assert(cuEventCreate(&end,0)==0);
    assert(cuEventCreate(&marker,2)==0);
    assert(cuEventElapsedTime(&elapsed,start,end)==CUDA_ERROR_INVALID_HANDLE);
    assert(cuEventRecord(start,stream)==0);
    CUdeviceptr at=ptr+4;
    unsigned value=3;
    void *params[]={&at,&value};
    assert(cuLaunchKernel(fn[0],2,1,2,8,1,1,0,stream,params,NULL)==0);
    value=17;
    assert(cuLaunchKernel(fn[1],2,1,2,8,1,1,0,stream,params,NULL)==0);
    value=0;
    assert(cuEventRecord(end,stream)==0);
    assert(cuEventQuery(end)==CUDA_ERROR_NOT_READY);
    assert(cuEventElapsedTime(&elapsed,start,end)==CUDA_ERROR_NOT_READY);
    assert(cuEventSynchronize(end)==0 && cuEventQuery(end)==0);
    assert(cuEventElapsedTime(&elapsed,start,end)==0 && elapsed>=0);
    assert(cuEventRecord(marker,stream)==0 && cuEventSynchronize(marker)==0);
    assert(cuEventElapsedTime(&elapsed,start,marker)==CUDA_ERROR_INVALID_HANDLE);
    unsigned words[33];
    assert(cuMemcpyDtoH_v2(words,ptr,sizeof(words))==0);
    assert(words[0]==7 && words[32]==7);
    for (unsigned i=0;i<31;i++) assert(words[i+1]==7*3+i+17);
    if (metal) {
        AKMetalStats stats;
        assert(akGetMetalStats(&stats)==0);
        assert(stats.dispatches==2 && stats.threads==64 && stats.batches==1);
        assert(stats.uploaded==sizeof(words) && stats.downloaded==sizeof(words));
    }
    assert(cuEventDestroy_v2(start)==0 && cuEventDestroy_v2(end)==0);
    assert(cuEventDestroy_v2(marker)==0);
    assert(cuStreamDestroy_v2(stream)==0);
    assert(cuModuleUnload(modules[0])==0 && cuModuleUnload(modules[1])==0);
    assert(cuMemFree_v2(ptr)==0 && cuCtxDestroy_v2(ctx)==0);
    puts("ok  same-name modules, 3D grid, opposite predicates, two dependent launches and event timing");
}

int main(int argc, char **argv) {
    int metal=argc==2 && !strcmp(argv[1],"--metal");
    if (metal) {
        CUresult result=akUseMetal();
        if (result==CUDA_ERROR_NO_DEVICE) { puts("SKIP: no Metal device"); return 77; }
        assert(result==CUDA_SUCCESS);
    } else if (argc==2 && !strcmp(argv[1],"--module")) {
        fd=open("/dev/akgpu",O_RDWR);
        if (fd<0) { perror("/dev/akgpu"); return 1; }
        assert(akUseDeviceQueue()==0);
    } else if (argc>1) {
        fprintf(stderr,"usage: %s [--module | --metal]\n",argv[0]);
        return 2;
    }
    if (!metal) ring_test();
    ptx_test();
    batch_test(metal);
    if (fd>=0) close(fd);
    return 0;
}
