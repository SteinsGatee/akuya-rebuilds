// SPDX-License-Identifier: GPL-2.0
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include "metal.h"
#include <string.h>

/* Lower the PTX parser's numeric IR to Metal source. Register numbers,
   immediates and resolved branch targets are the only generated tokens.
   No text from the input file is spliced into the shader. */
static NSString *operand(struct operand x) {
    return x.reg >= 0 ? [NSString stringWithFormat:@"r%d",x.reg] :
        [NSString stringWithFormat:@"%lluul",(unsigned long long)x.immediate];
}

static NSString *expression(const struct instruction *op) {
    NSString *a=operand(op->fields[1]), *b=operand(op->fields[2]), *c=operand(op->fields[3]);
    switch (op->opcode) {
        case LD_PARAM: return [NSString stringWithFormat:@"args.values[%u]",(unsigned)op->fields[1].immediate];
        case MOV: return a;
        case ADD32: return [NSString stringWithFormat:@"uint(%@) + uint(%@)",a,b];
        case ADD64: return [NSString stringWithFormat:@"%@ + %@",a,b];
        case SUB32: return [NSString stringWithFormat:@"uint(%@) - uint(%@)",a,b];
        case MUL32: return [NSString stringWithFormat:@"uint(%@) * uint(%@)",a,b];
        case MULW: return [NSString stringWithFormat:@"ulong(uint(%@)) * ulong(uint(%@))",a,b];
        case MAD: return [NSString stringWithFormat:@"uint(%@) * uint(%@) + uint(%@)",a,b,c];
        case FADD: return [NSString stringWithFormat:@"as_type<uint>(as_type<float>(uint(%@)) + as_type<float>(uint(%@)))",a,b];
        case FMUL: return [NSString stringWithFormat:@"as_type<uint>(as_type<float>(uint(%@)) * as_type<float>(uint(%@)))",a,b];
        case FMA32: return [NSString stringWithFormat:@"as_type<uint>(fma(as_type<float>(uint(%@)), as_type<float>(uint(%@)), as_type<float>(uint(%@))))",a,b,c];
        case LT: return [NSString stringWithFormat:@"uint(%@) < uint(%@)",a,b];
        case GE: return [NSString stringWithFormat:@"uint(%@) >= uint(%@)",a,b];
        case EQ: return [NSString stringWithFormat:@"uint(%@) == uint(%@)",a,b];
        case NE: return [NSString stringWithFormat:@"uint(%@) != uint(%@)",a,b];
        default: return nil;
    }
}

struct arguments {
    uint64_t values[AK_PARAMS];
    struct { uint32_t id, bytes, base, reserved; } buffers[AK_SLOTS];
};

static NSString *program(CUmodule module) {
    NSMutableString *source=[NSMutableString stringWithFormat:
        @"#include <metal_stdlib>\n"
         "using namespace metal;\n"
         "struct Table { ulong values[%u]; uint4 slots[%u]; };\n"
         "kernel void run_ptx(device uint *arena [[buffer(0)]],\n"
         " constant Table &args [[buffer(1)]], device atomic_uint *fault [[buffer(2)]],\n"
         " uint3 tid [[thread_position_in_threadgroup]], uint3 block [[threadgroup_position_in_grid]],\n"
         " uint3 size [[threads_per_threadgroup]], uint3 grid [[threadgroups_per_grid]]) {\n",
        AK_PARAMS, AK_SLOTS];
    static const char *builtin[]={"tid.x","tid.y","tid.z","block.x","block.y","block.z",
                                  "size.x","size.y","size.z","grid.x","grid.y","grid.z"};
    for (unsigned i=0; i<module->nregs; i++)
        [source appendFormat:@"ulong r%u=%s;\n",i,i<12?builtin[i]:"0"];
    [source appendString:@"uint pc=0;\n#pragma clang loop unroll(disable)\n"
        "for (uint step=0; step<65536; ++step) {switch(pc++) {\n"];
    for (unsigned i=0; i<module->nops; i++) {
        const struct instruction *op=&module->code[i];
        [source appendFormat:@"case %u: {\n",i];
        if (op->predicate >= 0)
            [source appendFormat:@"if ((r%d!=0)==%d) break;\n",op->predicate,op->inverse];
        int dst=op->fields[0].reg;
        switch (op->opcode) {
            case BRANCH:
                [source appendFormat:@"pc=%u;\n",(unsigned)op->fields[0].immediate];
                break;
            case RETURN:
                [source appendString:@"return;\n"];
                break;
            case LD_GLOBAL: case ST_GLOBAL: {
                bool load=op->opcode==LD_GLOBAL;
                NSString *addr=operand(op->fields[load?1:0]);
                [source appendFormat:@"ulong addr=%@; uint handle=uint(addr>>32); uint offset=uint(addr);\n"
                                     "uint4 slot=args.slots[handle%%%u];\n",addr,AK_SLOTS];
                [source appendString:
                    @"if(!handle || slot.x!=handle || (offset&3u) || slot.y<4u || offset>slot.y-4u) {"
                     "atomic_store_explicit(fault,700u,memory_order_relaxed); return;}\n"
                     "uint index=(slot.z+offset)>>2;\n"];
                if (load) [source appendFormat:@"r%d=arena[index];\n",dst];
                else [source appendFormat:@"arena[index]=uint(%@);\n",operand(op->fields[1])];
                break;
            }
            default: {
                NSString *value=expression(op);
                if (!value) return nil;
                [source appendFormat:@"r%d=%@;\n",dst,value];
                break;
            }
        }
        [source appendString:@"break;}\n"];
    }
    [source appendString:@"default: atomic_store_explicit(fault,218u,memory_order_relaxed); return; }}\n"
        "atomic_store_explicit(fault,701u,memory_order_relaxed); }"];
    return source;
}

@interface AKMetal : NSObject
@property(nonatomic,strong) id<MTLDevice> device;
@property(nonatomic,strong) id<MTLCommandQueue> queue;
@property(nonatomic,strong) id<MTLBuffer> staging, arena, fault;
@property(nonatomic) AKMetalStats stats;
@end
@implementation AKMetal
@end

CUresult metal_probe(char *name, size_t bytes) {
    @autoreleasepool {
        id<MTLDevice> device=MTLCreateSystemDefaultDevice();
        if (!device) return CUDA_ERROR_NO_DEVICE;
        snprintf(name,bytes,"%s · Metal",device.name.UTF8String);
        return CUDA_SUCCESS;
    }
}

void *metal_create(void) {
    @autoreleasepool {
        AKMetal *session=[AKMetal new];
        session.device=MTLCreateSystemDefaultDevice();
        session.queue=[session.device newCommandQueue];
        session.fault=[session.device newBufferWithLength:sizeof(uint32_t) options:MTLResourceStorageModeShared];
        if (!session.device || !session.queue || !session.fault) return NULL;
        session.stats=(AKMetalStats){.recommended_bytes=session.device.recommendedMaxWorkingSetSize};
        return (__bridge_retained void *)session;
    }
}

void metal_destroy(void *session) {
    if (session) CFRelease(session);
}

CUresult metal_compile(void *session, CUmodule module) {
    @autoreleasepool {
        AKMetal *state=(__bridge AKMetal *)session;
        NSString *source=program(module);
        if (!source) return CUDA_ERROR_NOT_SUPPORTED;
        NSError *error=nil;
        id<MTLLibrary> lib=[state.device newLibraryWithSource:source options:nil error:&error];
        if (!lib) {
            fprintf(stderr,"Metal compiler: %s\n",error.localizedDescription.UTF8String);
            return CUDA_ERROR_INVALID_PTX;
        }
        id<MTLFunction> fn=[lib newFunctionWithName:@"run_ptx"];
        id<MTLComputePipelineState> pipeline=[state.device newComputePipelineStateWithFunction:fn error:&error];
        if (!pipeline) {
            fprintf(stderr,"Metal pipeline: %s\n",error.localizedDescription.UTF8String);
            return CUDA_ERROR_NOT_SUPPORTED;
        }
        module->pipeline=(__bridge_retained void *)pipeline;
        return CUDA_SUCCESS;
    }
}

void metal_unload(CUmodule module) {
    if (module->pipeline) {
        CFRelease(module->pipeline);
        module->pipeline=NULL;
    }
}

static CUresult finish(id<MTLCommandBuffer> commands) {
    [commands commit];
    [commands waitUntilCompleted];
    if (commands.status!=MTLCommandBufferStatusCompleted) {
        fprintf(stderr,"Metal execution: %s\n",commands.error.localizedDescription.UTF8String);
        return CUDA_ERROR_UNKNOWN;
    }
    return CUDA_SUCCESS;
}

static void copy_buffer(id<MTLCommandBuffer> commands, id<MTLBuffer> src, id<MTLBuffer> dst, size_t bytes) {
    id<MTLBlitCommandEncoder> blit=[commands blitCommandEncoder];
    [blit copyFromBuffer:src sourceOffset:0 toBuffer:dst destinationOffset:0 size:bytes];
    [blit endEncoding];
}

CUresult metal_submit(void *session, const struct dispatch *jobs, unsigned count,
                      const struct ak_view *views) {
    @autoreleasepool {
        AKMetal *state=(__bridge AKMetal *)session;
        // A shared staging allocation plus a GPU-private arena. An opaque handle
        // can only address its own segment. Never pass a host pointer to MSL.
        struct arguments args={0};
        uint32_t bytes=0;
        for (unsigned i=0; i<AK_SLOTS; i++) {
            args.buffers[i].base=bytes;
            args.buffers[i].id=views[i].id;
            args.buffers[i].bytes=views[i].bytes;
            bytes+=(views[i].bytes+3u)&~3u;
        }
        if (!bytes) bytes=4;
        if (state.arena.length<bytes || state.staging.length<bytes) {
            state.staging=[state.device newBufferWithLength:bytes options:MTLResourceStorageModeShared];
            state.arena=[state.device newBufferWithLength:bytes options:MTLResourceStorageModePrivate];
            if (!state.staging || !state.arena) return CUDA_ERROR_OUT_OF_MEMORY;
        }
        uint8_t *base=state.staging.contents;
        for (unsigned i=0; i<AK_SLOTS; i++)
            if (views[i].bytes) memcpy(base+args.buffers[i].base,views[i].data,views[i].bytes);
        *(uint32_t *)state.fault.contents=0;
        id<MTLCommandBuffer> commands=[state.queue commandBuffer];
        if (!commands) return CUDA_ERROR_OUT_OF_MEMORY;
        copy_buffer(commands,state.staging,state.arena,bytes);
        uint64_t threads=0;
        for (unsigned i=0; i<count; i++) {
            const struct dispatch *job=&jobs[i];
            id<MTLComputePipelineState> pipeline=(__bridge id<MTLComputePipelineState>)job->fn->pipeline;
            MTLSize blocks=MTLSizeMake(job->grid[0],job->grid[1],job->grid[2]);
            MTLSize size=MTLSizeMake(job->block[0],job->block[1],job->block[2]);
            if (!pipeline || size.width*size.height*size.depth>pipeline.maxTotalThreadsPerThreadgroup)
                return CUDA_ERROR_LAUNCH_OUT_OF_RESOURCES;
            threads+=blocks.width*blocks.height*blocks.depth*size.width*size.height*size.depth;
            memcpy(args.values,job->args,sizeof(args.values));
            id<MTLComputeCommandEncoder> encoder=[commands computeCommandEncoder];
            if (!encoder) return CUDA_ERROR_OUT_OF_MEMORY;
            [encoder setComputePipelineState:pipeline];
            [encoder setBuffer:state.arena offset:0 atIndex:0];
            [encoder setBytes:&args length:sizeof(args) atIndex:1];
            [encoder setBuffer:state.fault offset:0 atIndex:2];
            [encoder dispatchThreadgroups:blocks threadsPerThreadgroup:size];
            [encoder endEncoding];
        }
        copy_buffer(commands,state.arena,state.staging,bytes);
        CUresult status=finish(commands);
        if (status) return status;
        uint32_t fault=*(uint32_t *)state.fault.contents;
        if (fault) return (CUresult)fault;
        for (unsigned i=0; i<AK_SLOTS; i++)
            if (views[i].bytes) memcpy(views[i].data,base+args.buffers[i].base,views[i].bytes);
        AKMetalStats results=state.stats;
        results.dispatches+=count;
        results.threads+=threads;
        results.uploaded+=bytes;
        results.downloaded+=bytes;
        results.batches++;
        results.gpu_ms+=(commands.GPUEndTime-commands.GPUStartTime)*1000.0;
        state.stats=results;
        return CUDA_SUCCESS;
    }
}

void metal_stats(void *session, AKMetalStats *out) {
    *out=((__bridge AKMetal *)session).stats;
}

CUresult metal_blit(void *session, size_t bytes, unsigned copies, double *milliseconds) {
    @autoreleasepool {
        if (!milliseconds || !copies || copies>256 || !bytes || bytes>(2u<<20) || bytes%4)
            return CUDA_ERROR_INVALID_VALUE;
        AKMetal *state=(__bridge AKMetal *)session;
        id<MTLBuffer> staging=[state.device newBufferWithLength:bytes options:MTLResourceStorageModeShared];
        id<MTLBuffer> a=[state.device newBufferWithLength:bytes options:MTLResourceStorageModePrivate];
        id<MTLBuffer> b=[state.device newBufferWithLength:bytes options:MTLResourceStorageModePrivate];
        if (!staging || !a || !b) return CUDA_ERROR_OUT_OF_MEMORY;
        uint32_t *host=staging.contents;
        for (size_t i=0;i<bytes/4;i++) host[i]=(uint32_t)i*31u+17u;
        id<MTLCommandBuffer> upload=[state.queue commandBuffer];
        copy_buffer(upload,staging,a,bytes);
        if (finish(upload)) return CUDA_ERROR_UNKNOWN;
        memset(host,0,bytes);
        id<MTLCommandBuffer> blits=[state.queue commandBuffer];
        id<MTLBlitCommandEncoder> encoder=[blits blitCommandEncoder];
        for (unsigned i=0;i<copies;i++)
            [encoder copyFromBuffer:(i%2 ? b : a) sourceOffset:0
                           toBuffer:(i%2 ? a : b) destinationOffset:0 size:bytes];
        [encoder endEncoding];
        if (finish(blits)) return CUDA_ERROR_UNKNOWN;
        id<MTLCommandBuffer> download=[state.queue commandBuffer];
        copy_buffer(download,copies%2 ? b : a,staging,bytes);
        if (finish(download)) return CUDA_ERROR_UNKNOWN;
        for (size_t i=0;i<bytes/4;i++)
            if (host[i]!=(uint32_t)i*31u+17u) return CUDA_ERROR_UNKNOWN;
        *milliseconds=(blits.GPUEndTime-blits.GPUStartTime)*1000;
        return CUDA_SUCCESS;
    }
}
