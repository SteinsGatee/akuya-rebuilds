#ifndef AK_PTX_H
#define AK_PTX_H
#include "akcuda.h"

enum op {
    LD_PARAM, LD_GLOBAL, ST_GLOBAL, MOV, ADD32, ADD64, SUB32, MUL32, MULW, MAD,
    FADD, FMUL, FMA32, LT, GE, EQ, NE, BRANCH, RETURN
};
enum { AK_PARAMS=16, AK_OPS=256, AK_REGS=128, AK_LABEL=48 };
struct operand { int reg; uint64_t immediate; };
struct instruction {
    int opcode, predicate, inverse;
    struct operand fields[4];
    char jump[AK_LABEL];
};
struct ak_module {
    struct ak_module *next;
    char name[AK_LABEL];
    unsigned nparams, nops, nregs;
    void *pipeline;
    unsigned sizes[AK_PARAMS];
    struct instruction code[AK_OPS];
};
struct dispatch {
    CUfunction fn;
    unsigned grid[3], block[3];
    uint64_t args[AK_PARAMS];
};

CUresult ptx_parse(CUmodule module, const char *image);
CUresult ptx_execute(const struct dispatch *job);
CUresult ak_read32(uint64_t addr, uint32_t *word);
CUresult ak_write32(uint64_t addr, uint32_t word);
#endif
