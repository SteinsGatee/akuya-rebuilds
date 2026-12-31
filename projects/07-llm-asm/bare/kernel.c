/* A 64-bit freestanding decoder shared by Multiboot and UEFI. The guest
   parses the original GGUF bytes without a host-side tensor plan or libc. */
#include "runtime.h"

void *memcpy(void *dest, const void *src, size_t n) {
    void *result = dest;
    __asm__ volatile("rep movsb" : "+D"(dest), "+S"(src), "+c"(n) :: "memory");
    return result;
}
void *memset(void *dest, int byte, size_t n) {
    void *result = dest;
    __asm__ volatile("rep stosb" : "+D"(dest), "+c"(n) : "a"(byte) : "memory");
    return result;
}
int memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *x=a, *y=b;
    for (size_t i=0; i<n; i++) if (x[i]!=y[i]) return x[i]-y[i];
    return 0;
}

static void put(char c) {
    __asm__ volatile("outb %0,$0xe9" :: "a"(c));
#ifndef AK_EFI
    static unsigned cursor;
    volatile uint16_t *screen=(volatile uint16_t *)0xb8000;
    if (c=='\n') cursor+=80-cursor%80;
    else screen[cursor++]=(uint8_t)c | 0x0b00;
    if (cursor>=80*25) cursor=0;
#endif
}
static void print(const char *s) { while (*s) put(*s++); }
static void number(unsigned value) {
    if (value>=10) number(value/10);
    put('0'+value%10);
}
static void bits(float x) {
    union { float f; uint32_t u; } value={.f=x};
    for (int n=28; n>=0; n-=4) put("0123456789abcdef"[(value.u>>n)&15]);
}

__attribute__((noreturn))
static void stop(unsigned code) {
    __asm__ volatile("outb %0,$0xf4" :: "a"((uint8_t)code));
    for (;;) __asm__ volatile("hlt");
}
__attribute__((noreturn))
static void fail(const char *s) {
    print("ERROR "); print(s); put('\n'); stop(17);
}

static uintptr_t heap, limit;
static void *array(size_t count, size_t width) {
    heap=(heap+63)&~(uintptr_t)63;
    if (heap>limit || !width || count>(limit-heap)/width) fail("guest RAM exhausted");
    void *p=(void *)heap;
    heap+=count*width;
    return memset(p,0,count*width);
}

#include "../decoder.h"

static float *workspace;
static void gemv(float *y, Ref matrix, const float *x, U cols, U rows) {
    size_t stride = checked(matrix,cols,rows);
    pack_input(packed,x,matrix.type,cols);
    const uint8_t *row=model+matrix.offset;
    for (U i=0; i<rows; i++, row+=stride)
        y[i]=row_dot(x,row,matrix.type,cols,packed,workspace);
}

typedef struct { const uint8_t *p; size_t len; } Text;
static const uint8_t *current, *end;
static Text *vocabulary;
static U arch, alignment=32, model_context, key_dim, value_dim, rope_dim, eos=~0U;
static U quant_mask;

static const uint8_t *take(uint64_t n) {
    if (n>(uint64_t)(end-current)) fail("truncated GGUF metadata");
    const uint8_t *data=current;
    current+=n;
    return data;
}

static U read_u32(void) {
    U value;
    __builtin_memcpy(&value,take(4),4);
    return value;
}

static uint64_t read_u64(void) {
    uint64_t value;
    __builtin_memcpy(&value,take(8),8);
    return value;
}

static Text text(void) {
    size_t n=read_u64();
    return (Text){take(n),n};
}

static int starts(Text *value, const char *prefix) {
    size_t n=0;
    while (prefix[n]) {
        if (n>=value->len || value->p[n]!=(uint8_t)prefix[n]) return 0;
        n++;
    }
    value->p+=n;
    value->len-=n;
    return 1;
}

static int is(Text value, const char *name) {
    return starts(&value,name) && !value.len;
}

static U layer_index(Text *name) {
    U index=0;
    if (!name->len || *name->p<'0' || *name->p>'9') fail("invalid tensor name");
    while (name->len && *name->p>='0' && *name->p<='9') {
        if (index>255) fail("invalid layer");
        index=index*10+(*name->p++-'0');
        name->len--;
    }
    if (!starts(name,".") || index>=cfg.depth) fail("bad layer index");
    return index;
}

static unsigned scalar_size(U kind) {
    static const uint8_t sizes[]={1,1,2,2,4,4,4,1,0,0,8,8,8};
    if (kind>=sizeof(sizes) || !sizes[kind]) fail("unsupported metadata type");
    return sizes[kind];
}

static void skip(U kind) {
    if (kind==8) { (void)text(); return; }
    if (kind!=9) { take(scalar_size(kind));return; }
    U subtype=read_u32();
    uint64_t n=read_u64();
    if (n>1u<<24) fail("array too long");
    if (subtype==8) {
        for (uint64_t i=0;i<n;i++) (void)text();
    } else take(n*scalar_size(subtype));
}

static U unsigned_field(U kind) {
    if (kind!=4) fail("expected u32 metadata");
    return read_u32();
}
static float float_field(U kind) {
    if (kind!=6) fail("expected f32 metadata");
    union {uint32_t u; float f;} v={.u=read_u32()};
    return v.f;
}

static void property(Text name, U kind) {
    if (is(name,"general.architecture") && kind==8) {
        Text type=text();
        arch=is(type,"qwen2") ? 2 : is(type,"qwen3") ? 3 : 0;
        if (!arch) fail("expected dense qwen2 or qwen3");
    } else if (is(name,"general.alignment")) alignment=unsigned_field(kind);
    else if (is(name,"tokenizer.ggml.eos_token_id")) eos=unsigned_field(kind);
    else if (is(name,"tokenizer.ggml.tokens") && kind==9) {
        if (read_u32()!=8) fail("invalid vocabulary");
        uint64_t n=read_u64();
        if (!n || n>1048576) fail("vocabulary size");
        cfg.vocab=(U)n;
        vocabulary=array(cfg.vocab,sizeof(Text));
        for (U i=0;i<cfg.vocab;i++) vocabulary[i]=text();
    } else if (starts(&name,"qwen2.") || starts(&name,"qwen3.")) {
        if (is(name,"embedding_length")) cfg.width=unsigned_field(kind);
        else if (is(name,"feed_forward_length")) cfg.hidden=unsigned_field(kind);
        else if (is(name,"block_count")) cfg.depth=unsigned_field(kind);
        else if (is(name,"attention.head_count")) cfg.heads=unsigned_field(kind);
        else if (is(name,"attention.head_count_kv")) cfg.kv=unsigned_field(kind);
        else if (is(name,"attention.key_length")) key_dim=unsigned_field(kind);
        else if (is(name,"attention.value_length")) value_dim=unsigned_field(kind);
        else if (is(name,"context_length")) model_context=unsigned_field(kind);
        else if (is(name,"rope.dimension_count")) rope_dim=unsigned_field(kind);
        else if (is(name,"rope.freq_base")) cfg.theta=float_field(kind);
        else if (is(name,"attention.layer_norm_rms_epsilon")) cfg.epsilon=float_field(kind);
        else if (is(name,"rope.scaling.type") && kind==8) {
            if (!is(text(),"none")) fail("RoPE scaling not supported");
        } else skip(kind);
    } else skip(kind);
}

static void assign(Ref *dest, Ref source, uint64_t cols, uint64_t rows, U want_cols, U want_rows) {
    if (dest->present || cols!=want_cols || rows!=want_rows || !row_size(source.type,want_cols))
        fail("tensor shape, type or duplicate");
    *dest=source;
}

static void tensor(void) {
    Text name=text();
    U rank=read_u32();
    if (rank!=1 && rank!=2) fail("expected vector or matrix");
    uint64_t cols=read_u64(), rows=rank==1 ? 1 : read_u64();
    U kind=read_u32();
    Ref source={read_u64(),kind,1};
    if (kind<32) quant_mask|=1U<<kind;
    U h=cfg.width, f=cfg.hidden, qdim=cfg.heads*cfg.dim, kv=cfg.kv*cfg.dim;
#define RECORD(label,dest,n,m) if (is(name,label)) { assign(&(dest),source,cols,rows,(n),(m)); return; }
    RECORD("token_embd.weight",embed,h,cfg.vocab)
    RECORD("output_norm.weight",norm,h,1)
    RECORD("output.weight",readout,h,cfg.vocab)
    if (!starts(&name,"blk.")) return;
    U index=layer_index(&name);
    Layer *w=&layers[index];
    RECORD("attn_norm.weight",w->norm,h,1)
    RECORD("attn_q.weight",w->q,h,qdim)
    RECORD("attn_k.weight",w->k,h,kv)
    RECORD("attn_v.weight",w->v,h,kv)
    RECORD("attn_q.bias",w->qb,qdim,1)
    RECORD("attn_k.bias",w->kb,kv,1)
    RECORD("attn_v.bias",w->vb,kv,1)
    RECORD("attn_q_norm.weight",w->qnorm,cfg.dim,1)
    RECORD("attn_k_norm.weight",w->knorm,cfg.dim,1)
    RECORD("attn_output.weight",w->output,qdim,h)
    RECORD("ffn_norm.weight",w->ff_norm,h,1)
    RECORD("ffn_gate.weight",w->gate,h,f)
    RECORD("ffn_up.weight",w->up,h,f)
    RECORD("ffn_down.weight",w->down,f,h)
#undef RECORD
}

static void read_gguf(const uint8_t *file, size_t bytes, U context) {
    current=file;
    end=file+bytes;
    if (memcmp(take(4),"GGUF",4)) fail("missing GGUF magic");
    U version=read_u32();
    if (version!=2 && version!=3) fail("GGUF version");
    uint64_t n=read_u64(), properties=read_u64();
    if (n>65536 || properties>65536) fail("GGUF count");
    memcpy(cfg.magic,"AKQ1",4);
    cfg.theta=10000;
    cfg.context=context;
    for (uint64_t i=0;i<properties;i++) {
        Text name=text();
        property(name,read_u32());
    }
    if (!arch || !cfg.heads || context>model_context) fail("model context or architecture");
    cfg.dim=key_dim ? key_dim : cfg.width/cfg.heads;
    if ((value_dim && value_dim!=cfg.dim) || (rope_dim && rope_dim!=cfg.dim)) fail("head dimensions");
    validate_config();
    layers=array(cfg.depth,sizeof(Layer));
    for (uint64_t i=0;i<n;i++) tensor();
    if (!alignment || alignment>65536) fail("alignment");
    size_t padding=(alignment-(current-file)%alignment)%alignment;
    take(padding);
    model=current;
    model_size=end-current;
    if (!readout.present) readout=embed;
    if (!embed.present || !norm.present) fail("missing embedding or final norm");
    if (arch==3) {
        for (U i=0;i<cfg.depth;i++)
            if (!layers[i].qnorm.present || !layers[i].knorm.present) fail("missing Qwen3 Q/K norm");
    }
    workspace=vector(allocate_buffers());
    print("GGUF qwen"); number(arch); print(" layers="); number(cfg.depth);
    print(" width="); number(cfg.width); print(" vocab="); number(cfg.vocab);
    if (quant_mask&(1U<<Q8_0)) print(" Q8_0");
    if (quant_mask&(1U<<Q4_0)) print(" Q4_0");
    if (quant_mask&(1U<<Q4_K)) print(" Q4_K");
    if (quant_mask&(1U<<Q5_K)) print(" Q5_K");
    if (quant_mask&(1U<<Q6_K)) print(" Q6_K");
    put('\n');
}

static const char *argument(const char *cmd, const char *key) {
    while (*cmd) {
        const char *word=cmd, *pattern=key;
        while (*word && *word==*pattern) {word++;pattern++;}
        if (!*pattern) return word;
        while (*cmd && *cmd!=' ') cmd++;
        while (*cmd==' ') cmd++;
    }
    fail("expected ids=... count=...");
}

static U decimal(const char **at) {
    const char *s=*at;
    if (*s<'0' || *s>'9') fail("expected token number");
    U result=0;
    while (*s>='0' && *s<='9') {
        if (result>1048576) fail("token number out of range");
        result=result*10+(*s++-'0');
    }
    *at=s;
    return result;
}

/* Reverse the GPT-2 byte alphabet. Keep the debug stream ASCII-safe even
   if the byte-level model emits control characters or split UTF-8. */
static void output_piece(Text token) {
    for (size_t i=0;i<token.len;i++) {
        U code=token.p[i];
        if (code>=192 && code<224 && i+1<token.len && (token.p[i+1]&192)==128) {
            U wide=((code&31)<<6) | (token.p[i+1]&63);
            if (wide<=323) {
                i++;
                code=wide;
                if (code>=256) code=code<289 ? code-256 : code<323 ? code-162 : 173;
            }
        }
        if (code>=32 && code<127 && code!='\\') put((char)code);
        else {
            print("\\x");
            put("0123456789abcdef"[(code>>4)&15]);
            put("0123456789abcdef"[code&15]);
        }
    }
}

__attribute__((noreturn))
static void infer(uintptr_t start, uintptr_t last, const char *cmd) {
    heap=(last+4095)&~(uintptr_t)4095;
    const char *ids=argument(cmd,"ids="), *length=argument(cmd,"count=");
    U count=decimal(&length), n=0, tokens[1024];
    if (!count || count>256) fail("choose 1..256 generated tokens");
    for (;;) {
        if (n==1024) fail("too many input tokens");
        tokens[n++]=decimal(&ids);
        if (*ids!=',') break;
        ids++;
    }
    read_gguf((const uint8_t *)start,last-start,n+count-1);
    for (U i=0;i<n;i++) forward(tokens[i],i,i==n-1);
    U generated[256], total=0;
    for (U i=0;i<count;i++) {
        U best=0;
        for (U j=1;j<cfg.vocab;j++) if (logits[j]>logits[best]) best=j;
        print("TOKEN "); number(best); put(' '); bits(logits[best]); put('\n');
        if (best==eos) break;
        generated[total++]=best;
        if (i+1<count) forward(best,n+i,1);
    }
    print("TEXT ");
    for (U i=0;i<total;i++) output_piece(vocabulary[generated[i]]);
    put('\n');
    print("DONE\n");
    stop(16);
}

#ifdef AK_EFI
#include "efi.inc"
#else
__attribute__((section(".entry"),used,noreturn))
void boot64(const uint32_t *info) {
    print("AKQ 64-bit guest\n");
    if ((info[0]&13)!=13 || info[5]!=1) fail("need memory, command line and one model module");
    const U *module=(const U *)(uintptr_t)info[6];
    uintptr_t start=module[0], last=module[1];
    limit=0x100000 + (uintptr_t)info[2]*1024;
    if (last<=start || last>limit || start<0x101000) fail("invalid module range");
    const char *cmd=(const char *)(uintptr_t)info[4];
    infer(start,last,cmd);
}
#endif
