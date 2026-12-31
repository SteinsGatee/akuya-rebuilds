; Floating-point functions used only in the no-libc build. RoPE takes FP64
; arguments; expf returns FP32. No host callbacks, system calls or lookup files.
bits 64
section .text
global ak_sin, ak_cos, ak_pow, ak_exp, ak_round, ak_sqrt

ak_sin:
    sub rsp, 8
    movsd [rsp], xmm0
    fld qword [rsp]
    fsin
    jmp return_double
ak_cos:
    sub rsp, 8
    movsd [rsp], xmm0
    fld qword [rsp]
    fcos
    jmp return_double

; x^y = 2^(y * log2(x))
ak_pow:
    sub rsp, 8
    movsd [rsp], xmm1
    fld qword [rsp]
    movsd [rsp], xmm0
    fld qword [rsp]
    fyl2x
    call power_of_two
return_double:
    fstp qword [rsp]
    movsd xmm0, [rsp]
    add rsp, 8
    ret

ak_exp:
    sub rsp, 8
    movss [rsp], xmm0
    fld dword [rsp]
    fldl2e
    fmulp st1, st0
    call power_of_two
    fstp dword [rsp]
    movss xmm0, [rsp]
    add rsp, 8
    ret

; f2xm1 needs the fractional part in [-1,1]. fscale restores the integer.
power_of_two:
    fld st0
    frndint
    fxch st1
    fsub st0, st1
    f2xm1
    fld1
    faddp st1, st0
    fscale
    fstp st1
    ret

ak_round:
    cvtss2si eax, xmm0
    cvtsi2ss xmm0, eax
    ret
ak_sqrt:
    sqrtss xmm0, xmm0
    ret
%ifidn __OUTPUT_FORMAT__,elf64
section .note.GNU-stack noalloc noexec nowrite progbits
%endif
