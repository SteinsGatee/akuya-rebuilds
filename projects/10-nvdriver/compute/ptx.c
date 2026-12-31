/* An interpreter for scalar PTX kernels. The parser resolves labels, register
   names and parameters once, before any launch. No native guest code runs. */
#define _POSIX_C_SOURCE 200809L
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "ptx.h"

enum op {
    LD_PARAM, LD_GLOBAL, ST_GLOBAL, MOV, ADD32, ADD64, SUB32, MUL32, MULW, MAD,
    FADD, FMUL, FMA32, LT, GE, EQ, NE, BRANCH, RETURN
};
static const struct { const char *name; int op, count; } opcodes[] = {
    {"ld.param.u32",LD_PARAM,2}, {"ld.param.u64",LD_PARAM,2}, {"ld.param.f32",LD_PARAM,2},
    {"ld.global.u32",LD_GLOBAL,2}, {"ld.global.f32",LD_GLOBAL,2},
    {"st.global.u32",ST_GLOBAL,2}, {"st.global.f32",ST_GLOBAL,2},
    {"mov.u32",MOV,2}, {"mov.b32",MOV,2}, {"mov.u64",MOV,2}, {"mov.f32",MOV,2},
    {"add.u32",ADD32,3}, {"add.s32",ADD32,3}, {"add.u64",ADD64,3},
    {"sub.u32",SUB32,3}, {"mul.lo.u32",MUL32,3}, {"mul.wide.u32",MULW,3},
    {"mad.lo.u32",MAD,4}, {"add.f32",FADD,3}, {"mul.f32",FMUL,3},
    {"fma.rn.f32",FMA32,4}, {"setp.lt.u32",LT,3}, {"setp.ge.u32",GE,3},
    {"setp.eq.u32",EQ,3}, {"setp.ne.u32",NE,3}, {"bra",BRANCH,1}, {"ret",RETURN,0}
};

struct names {
    char parameters[AK_PARAMS][AK_LABEL], registers[AK_REGS][AK_LABEL], labels[AK_OPS][AK_LABEL];
    unsigned nregs, nlabels, offsets[AK_OPS];
};

static char *trim(char *s) {
    while (isspace((unsigned char)*s)) s++;
    char *end = s + strlen(s);
    while (end > s && isspace((unsigned char)end[-1])) *--end = 0;
    return s;
}

static int slot(struct names *n, const char *token) {
    if (!token || token[0] != '%' || strlen(token) >= AK_LABEL) return -1;
    for (unsigned i=0; i<n->nregs; i++) if (!strcmp(token, n->registers[i])) return (int)i;
    if (n->nregs >= AK_REGS) return -1;
    strcpy(n->registers[n->nregs], token);
    return (int)n->nregs++;
}

static int instruction(CUmodule module, struct names *n, char *line) {
    if (module->nops >= AK_OPS) return 0;
    struct instruction *op = &module->code[module->nops++];
    const char *delimiters = " ,\r\n\t[]";
    char *cursor, *word = strtok_r(line, delimiters, &cursor);
    op->predicate = -1;
    if (word && word[0]=='@') {
        op->inverse = word[1]=='!';
        op->predicate = slot(n, word + 1 + op->inverse);
        if (op->predicate < 0) return 0;
        word = strtok_r(NULL, delimiters, &cursor);
    }
    if (!word) return 0;
    int count = -1;
    for (unsigned i=0; i<sizeof(opcodes)/sizeof(opcodes[0]); i++) {
        if (!strcmp(word, opcodes[i].name)) {
            count = opcodes[i].count;
            op->opcode = opcodes[i].op;
            break;
        }
    }
    if (count < 0) return 0;
    for (int j=0; j<count; j++) {
        struct operand *a = &op->fields[j];
        word = strtok_r(NULL, delimiters, &cursor);
        if (!word || strlen(word)>=AK_LABEL) return 0;
        a->reg = -1;
        if (op->opcode == BRANCH) {
            strcpy(op->jump,word);
        } else if (op->opcode == LD_PARAM && j==1) {
            unsigned p=0;
            while (p<module->nparams && strcmp(word,n->parameters[p])) p++;
            if (p == module->nparams) return 0;
            a->immediate = p;
        } else if (*word == '%') {
            a->reg = slot(n, word);
            if (a->reg < 0 || (!j && a->reg < 12)) return 0;
        } else {
            if (!j) return 0;
            char *end;
            int is_hex_float = word[0] == '0' && word[1] == 'f';
            a->immediate = strtoull(word + (is_hex_float ? 2 : 0), &end, is_hex_float ? 16 : 0);
            if (*end) return 0;
        }
    }
    return strtok_r(NULL, delimiters, &cursor) == NULL;
}

static int compile(CUmodule module, char *text) {
    struct names n = {0};
    const char *special[] = {"%tid.x","%tid.y","%tid.z","%ctaid.x","%ctaid.y","%ctaid.z",
                             "%ntid.x","%ntid.y","%ntid.z","%nctaid.x","%nctaid.y","%nctaid.z"};
    for (unsigned i=0; i<12; i++) slot(&n, special[i]);
    for (char *p = text; *p; p++) {
        if (*p=='/' && p[1]=='/') {
            while (*p && *p!='\n') *p++ = ' ';
            if (!*p) break;
        }
    }
    char *entry = strstr(text, ".entry");
    if (!entry) return 0;
    char *args = strchr(entry, '(');
    char *end = args ? strchr(args+1, ')') : NULL;
    char *body = end ? strchr(end+1, '{') : NULL;
    char *last = body ? strchr(body+1, '}') : NULL;
    if (!last || *trim(last+1)) return 0;
    *args++ = 0;
    *end = 0;
    *last = 0;
    char *name = trim(entry+6);
    if (!*name || strlen(name)>=AK_LABEL) return 0;
    strcpy(module->name, name);
    char *cursor;
    for (char *arg=strtok_r(args,",",&cursor); arg; arg=strtok_r(NULL,",",&cursor)) {
        unsigned i = module->nparams++;
        char type[16], tail[16];
        if (i>=AK_PARAMS || sscanf(arg, " .param %15s %47s %15s", type, n.parameters[i], tail) != 2)
            return 0;
        if (!strcmp(type, ".u64")) module->sizes[i] = 8;
        else if (!strcmp(type, ".u32") || !strcmp(type, ".f32")) module->sizes[i] = 4;
        else return 0;
    }
    for (char *line=strtok_r(body+1, ";", &cursor); line; line=strtok_r(NULL, ";", &cursor)) {
        line = trim(line);
        if (!*line || !strncmp(line, ".reg ", 5) || !strncmp(line, ".reg\t", 5)) continue;
        char *colon = strchr(line, ':');
        if (colon) {
            *colon = 0;
            if (n.nlabels>=AK_OPS || strlen(line)>=AK_LABEL) return 0;
            strcpy(n.labels[n.nlabels],trim(line));
            n.offsets[n.nlabels++] = module->nops;
            line = trim(colon + 1);
        }
        if (*line && !instruction(module, &n, line)) return 0;
    }
    for (unsigned i=0; i<module->nops; i++) {
        struct instruction *op = &module->code[i];
        if (op->opcode != BRANCH) continue;
        unsigned j=0;
        while (j<n.nlabels && strcmp(n.labels[j],op->jump)) j++;
        if (j==n.nlabels || n.offsets[j]>=module->nops) return 0;
        op->fields[0].immediate = n.offsets[j];
    }
    return module->nops && module->code[module->nops-1].opcode == RETURN;
}

CUresult ptx_parse(CUmodule module, const char *image) {
    if (!module || !image || strnlen(image,65536)==65536) return CUDA_ERROR_INVALID_PTX;
    char *copy = strdup(image);
    if (!copy) return CUDA_ERROR_OUT_OF_MEMORY;
    int ok = compile(module, copy);
    free(copy);
    return ok ? CUDA_SUCCESS : CUDA_ERROR_INVALID_PTX;
}

static uint64_t value(struct operand arg, const uint64_t *regs) {
    return arg.reg < 0 ? arg.immediate : regs[arg.reg];
}
static float as_float(uint32_t bits) { float v; memcpy(&v,&bits,4); return v; }
static uint32_t as_bits(float v) { uint32_t bits; memcpy(&bits,&v,4); return bits; }

static CUresult execute_thread(const struct dispatch *job, const unsigned thread[3], const unsigned block[3]) {
    uint64_t r[AK_REGS] = {0};
    for (int i=0; i<3; i++) {
        r[i] = thread[i]; r[3+i] = block[i]; r[6+i] = job->block[i]; r[9+i] = job->grid[i];
    }
    unsigned pc=0;
    for (unsigned steps=0; steps<65536 && pc<job->fn->nops; steps++) {
        const struct instruction *op = &job->fn->code[pc++];
        if (op->predicate>=0 && !!r[op->predicate] == op->inverse) continue;
        if (op->opcode==RETURN) return CUDA_SUCCESS;
        if (op->opcode==BRANCH) { pc=op->fields[0].immediate; continue; }
        int dest = op->fields[0].reg;
        uint64_t a = value(op->fields[1],r), b = value(op->fields[2],r), c = value(op->fields[3],r);
        switch (op->opcode) {
        case LD_PARAM: r[dest] = job->args[a]; break;
        case LD_GLOBAL: {
            uint32_t word;
            if (ak_read32(a, &word)) return CUDA_ERROR_ILLEGAL_ADDRESS;
            r[dest]=word;
            break;
        }
        case ST_GLOBAL:
            if (ak_write32(r[dest], (uint32_t)a)) return CUDA_ERROR_ILLEGAL_ADDRESS;
            break;
        case MOV: r[dest] = a; break;
        case ADD32: r[dest] = (uint32_t)(a+b); break;
        case ADD64: r[dest] = a+b; break;
        case SUB32: r[dest] = (uint32_t)(a-b); break;
        case MUL32: r[dest] = (uint32_t)(a*b); break;
        case MULW: r[dest] = (uint64_t)(uint32_t)a * (uint32_t)b; break;
        case MAD: r[dest] = (uint32_t)(a*b+c); break;
        case FADD: r[dest] = as_bits(as_float(a) + as_float(b)); break;
        case FMUL: r[dest] = as_bits(as_float(a) * as_float(b)); break;
        case FMA32: r[dest] = as_bits(fmaf(as_float(a), as_float(b), as_float(c))); break;
        case LT: r[dest] = (uint32_t)a < (uint32_t)b; break;
        case GE: r[dest] = (uint32_t)a >= (uint32_t)b; break;
        case EQ: r[dest] = (uint32_t)a == (uint32_t)b; break;
        case NE: r[dest] = (uint32_t)a != (uint32_t)b; break;
        default: return CUDA_ERROR_INVALID_PTX;
        }
    }
    return CUDA_ERROR_LAUNCH_OUT_OF_RESOURCES;
}

CUresult ptx_execute(const struct dispatch *job) {
    unsigned b[3], t[3];
    for (b[2]=0; b[2]<job->grid[2]; b[2]++)
    for (b[1]=0; b[1]<job->grid[1]; b[1]++)
    for (b[0]=0; b[0]<job->grid[0]; b[0]++)
    for (t[2]=0; t[2]<job->block[2]; t[2]++)
    for (t[1]=0; t[1]<job->block[1]; t[1]++)
    for (t[0]=0; t[0]<job->block[0]; t[0]++) {
        CUresult result = execute_thread(job,t,b);
        if (result != CUDA_SUCCESS) return result;
    }
    return CUDA_SUCCESS;
}
