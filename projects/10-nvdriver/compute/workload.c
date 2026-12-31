/* One unchanged CUDA host program. The linker chooses the software driver or
   the user's installed NVIDIA libcuda.so.1, and both receive the same PTX. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "akcuda.h"

#define CUDA(expr) do { CUresult code=(expr); if (code) { \
    fprintf(stderr,"%s failed: CUDA status %d\n", #expr, code); exit(1); } } while (0)

static void run(CUstream stream, int matrix) {
    const unsigned n = matrix ? 13 : 1003;
    const unsigned count = matrix ? n*n : n;
    const size_t bytes = count*sizeof(float);
    const char *name = matrix ? "matrix" : "saxpy";
    FILE *file=fopen(matrix?"examples/matrix.ptx":"examples/saxpy.ptx","rb");
    if (!file) { perror("open examples/*.ptx"); exit(1); }
    char ptx[16384] = {0};
    size_t length=fread(ptx,1,sizeof(ptx)-1,file);
    if (!length || !feof(file)) { fprintf(stderr,"bad PTX file\n"); exit(1); }
    fclose(file);
    float *a=malloc(bytes), *b=malloc(bytes), *out=malloc(bytes);
    if (!a || !b || !out) exit(1);
    for (unsigned i=0;i<count;i++) {
        a[i] = ((int)(i%17)-7)/4.0f;
        b[i] = ((int)((i*11)%23)-8)/8.0f;
    }
    CUmodule module;
    CUfunction kernel;
    CUdeviceptr x, y, dst, copy;
    CUDA(cuModuleLoadData(&module,ptx));
    CUDA(cuModuleGetFunction(&kernel,module,name));
    CUDA(cuMemAlloc_v2(&x,bytes));
    CUDA(cuMemAlloc_v2(&y,bytes));
    CUDA(cuMemAlloc_v2(&dst,bytes));
    CUDA(cuMemAlloc_v2(&copy,bytes));
    CUDA(cuMemcpyHtoD_v2(x,a,bytes));
    CUDA(cuMemcpyHtoD_v2(y,b,bytes));
    CUDA(cuMemsetD32_v2(dst,0x7fc00000u,count));
    float factor=2.5f;
    unsigned extent=n;
    void *args[]={&x,&y,&dst,&extent,&factor};
    if (matrix) {
        CUDA(cuLaunchKernel(kernel,(n+7)/8,(n+7)/8,1,8,8,1,0,stream,args,NULL));
    } else {
        CUDA(cuLaunchKernel(kernel,(n+127)/128,1,1,128,1,1,0,stream,args,NULL));
    }
    extent=0; /* launch must copy the argument values before returning */
    CUDA(cuStreamSynchronize(stream));
    CUDA(cuMemcpyDtoD_v2(copy,dst,bytes));
    CUDA(cuMemcpyDtoH_v2(out,copy,bytes));
    for (unsigned i=0;i<count;i++) {
        float expected=0;
        if (matrix) {
            for (unsigned j=0;j<n;j++)
                expected += a[(i/n)*n+j] * b[j*n+i%n];
        } else {
            expected = a[i]*factor + b[i];
        }
        if (out[i] != expected) {
            fprintf(stderr,"%s[%u]: %.8f vs %.8f\n",name,i,out[i],expected);
            exit(1);
        }
    }
    printf("%s: %u/%u FP32 results match host calculation\n",name,count,count);
    CUDA(cuMemFree_v2(copy));
    CUDA(cuMemFree_v2(dst));
    CUDA(cuMemFree_v2(y));
    CUDA(cuMemFree_v2(x));
    CUDA(cuModuleUnload(module));
    free(a); free(b); free(out);
}

int main(int argc, char **argv) {
#ifndef HARDWARE
    if (argc==2 && !strcmp(argv[1],"--module")) CUDA(akUseDeviceQueue());
    else if (argc>1) { fprintf(stderr,"usage: %s [--module]\n",argv[0]); return 2; }
#else
    (void)argc; (void)argv;
#endif
    CUDA(cuInit(0));
    int count;
    CUdevice device;
    CUcontext ctx;
    CUstream stream;
    size_t available, total, after;
    char name[256];
    CUDA(cuDeviceGetCount(&count));
    if (!count) { fprintf(stderr,"No CUDA device\n"); return 1; }
    CUDA(cuDeviceGet(&device,0));
    CUDA(cuDeviceGetName(name,sizeof(name),device));
    CUDA(cuCtxCreate_v2(&ctx,0,device));
    CUDA(cuMemGetInfo_v2(&available,&total));
    printf("%s · %zu MiB free / %zu MiB total\n", name, available>>20, total>>20);
    CUDA(cuStreamCreate(&stream,0));
    run(stream,0);
    run(stream,1);
    CUDA(cuStreamDestroy_v2(stream));
    CUDA(cuCtxSynchronize());
    CUDA(cuMemGetInfo_v2(&after,&total));
    CUDA(cuCtxDestroy_v2(ctx));
#ifndef HARDWARE
    if (after != available) { fprintf(stderr,"device buffer leak\n"); return 1; }
#endif
    return 0;
}
