; System V x86-64 ABI. All loops operate on rows in mapped GGUF blocks.
bits 64
default rel
%ifidn __OUTPUT_FORMAT__,macho64
    %define dot32 _dot32
    %define dot4pair _dot4pair
    %define dot8 _dot8
    %define axpy _axpy
%endif
section .text
%macro horizontal_sum 0
    movhlps xmm1, xmm0
    addps xmm0, xmm1
    movaps xmm1, xmm0
    shufps xmm1, xmm1, 1
    addss xmm0, xmm1
%endmacro

; float dot32(float *x, float *weights, unsigned count)
global dot32
align 16
dot32:
    xorps xmm0, xmm0
    xor eax, eax
    cmp edx, 4
    jb .tail
    lea ecx, [edx - 3]
.loop:
    movups xmm1, [rdi + rax*4]
    movups xmm2, [rsi + rax*4]
    mulps xmm1, xmm2
    addps xmm0, xmm1
    add eax, 4
    cmp eax, ecx
    jb .loop
.tail:
    cmp eax, edx
    je .sum
    movss xmm1, [rdi + rax*4]
    mulss xmm1, [rsi + rax*4]
    addss xmm0, xmm1
    inc eax
    jmp .tail
.sum:
    horizontal_sum
    ret

; Eight signed input bytes are expanded to words by copying the sign bit.
%macro signed_words 1
    punpcklbw %1, %1
    psraw %1, 8
%endmacro
%macro reduce_i32 2
    pshufd %2, %1, 0x4e
    paddd %1, %2
    pshufd %2, %1, 0xb1
    paddd %1, %2
%endmacro

; uint64_t dot4pair(uint8_t *packed, int8_t *x)
; Two signed int32 results, low nibbles first. Products use non-saturating
; SSE2 word multiplies so arbitrary Q4 codes and negative inputs are exact.
global dot4pair
align 16
dot4pair:
    pxor xmm0, xmm0
    pxor xmm1, xmm1
    pxor xmm2, xmm2
    pcmpeqd xmm3, xmm3
    psrlw xmm3, 12
%assign off 0
%rep 4
    movq xmm4, [rdi + off]
    movq xmm5, [rsi + off]
    movq xmm6, [rsi + off + 32]
    punpcklbw xmm4, xmm2
    movdqa xmm7, xmm4
    pand xmm4, xmm3
    psrlw xmm7, 4
    signed_words xmm5
    signed_words xmm6
    pmaddwd xmm4, xmm5
    pmaddwd xmm7, xmm6
    paddd xmm0, xmm4
    paddd xmm1, xmm7
%assign off off + 8
%endrep
    reduce_i32 xmm0, xmm2
    reduce_i32 xmm1, xmm2
    punpckldq xmm0, xmm1
    movq rax, xmm0
    ret

; int dot8(int8_t *weights, int8_t *x), one Q8_0 group
global dot8
align 16
dot8:
    pxor xmm0, xmm0
%assign off 0
%rep 4
    movq xmm1, [rdi + off]
    movq xmm2, [rsi + off]
    signed_words xmm1
    signed_words xmm2
    pmaddwd xmm1, xmm2
    paddd xmm0, xmm1
%assign off off + 8
%endrep
    reduce_i32 xmm0, xmm1
    movd eax, xmm0
    ret

; void axpy(float *output, float *x, unsigned count, float scale)
global axpy
align 16
axpy:
    shufps xmm0, xmm0, 0
    xor eax, eax
    cmp edx, 4
    jb .tail
    lea ecx, [edx - 3]
.loop:
    movups xmm1, [rsi + rax*4]
    movups xmm2, [rdi + rax*4]
    mulps xmm1, xmm0
    addps xmm1, xmm2
    movups [rdi + rax*4], xmm1
    add eax, 4
    cmp eax, ecx
    jb .loop
.tail:
    cmp eax, edx
    je .done
    movss xmm1, [rsi + rax*4]
    mulss xmm1, xmm0
    addss xmm1, [rdi + rax*4]
    movss [rdi + rax*4], xmm1
    inc eax
    jmp .tail
.done:
    ret

%ifidn __OUTPUT_FORMAT__,elf64
section .note.GNU-stack noalloc noexec nowrite progbits
%endif
