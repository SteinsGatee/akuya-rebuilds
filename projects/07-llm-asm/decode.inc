default abs
; decode(rdi = NUL-terminated printable prefix)
; Returns eax = length including LF in [output], or zero on invalid input.
; The Linux and BIOS programs use this exact routine. Token 0 means start/end.
%include "build/model.inc"
quarter:    dd 0.25
floor_exp:  dd -32.0
step_exp:   dd 0.0009765625
one:        dd 1.0
align 16
decode:
    mov r12, rdi
    xor r13d, r13d               ; position
    xor r14d, r14d               ; previous token
.token:
    imul eax, r14d, 4*D
    imul ebx, r13d, 4*D
    xor ecx, ecx
.embed:
    movups xmm0, [embed + rax + rcx]
    movups xmm1, [pos + rbx + rcx]
    addps xmm0, xmm1
    movups [x + rcx], xmm0
    add ecx, 16
    cmp ecx, D*4
    jb .embed

%macro mat 5
    lea rdi, [%1]
    lea rsi, [%2]
    lea rdx, [%3]
    mov ecx, %4
    mov r8d, %5
    call gemv
%endmacro
    mat wq, x, query, D, D
    mat wk, x, keys + rbx, D, D
    mat wv, x, values + rbx, D, D
    lea r15d, [r13 + 1]
    mat keys, query, scores, D, r15d

    ; Stable softmax. (1 + z/1024)^1024 approximates exp(z) on [-32, 0].
    movss xmm2, [scores]
    xor ecx, ecx
.max:
    maxss xmm2, [scores + rcx*4]
    inc ecx
    cmp ecx, r15d
    jb .max
    xor ecx, ecx
    xorps xmm3, xmm3
.exponentiate:
    movss xmm0, [scores + rcx*4]
    subss xmm0, xmm2
    mulss xmm0, [quarter]
    maxss xmm0, [floor_exp]
    mulss xmm0, [step_exp]
    addss xmm0, [one]
%rep 10
    mulss xmm0, xmm0
%endrep
    movss [scores + rcx*4], xmm0
    addss xmm3, xmm0
    inc ecx
    cmp ecx, r15d
    jb .exponentiate
    xor ecx, ecx
    mov edi, values
.weighted_sum:
    movss xmm0, [scores + rcx*4]
    divss xmm0, xmm3
    shufps xmm0, xmm0, 0
    xor eax, eax
.value:
    movups xmm1, [rdi]
    mulps xmm1, xmm0
    movups xmm2, [x + rax]
    addps xmm1, xmm2
    movups [x + rax], xmm1
    add edi, 16
    add eax, 16
    cmp eax, D*4
    jb .value
    inc ecx
    cmp ecx, r15d
    jb .weighted_sum
    mat up, x, hidden, D, 2*D
    xorps xmm0, xmm0
    xor eax, eax
.relu:
    movups xmm1, [hidden + rax]
    maxps xmm1, xmm0
    movups [hidden + rax], xmm1
    add eax, 16
    cmp eax, 2*D*4
    jb .relu
    mat down, hidden, residual, 2*D, D
    xor eax, eax
.skip:
    movups xmm0, [residual + rax]
    movups xmm1, [x + rax]
    addps xmm0, xmm1
    movups [x + rax], xmm0
    add eax, 16
    cmp eax, D*4
    jb .skip
    mat head, x, logits, D, V

    xor r14d, r14d
    mov al, [r12]
    test al, al
    jz .predict
    inc r12
    cmp r15d, T
    je .bad
.lookup:
    inc r14d
    cmp r14d, V
    jae .bad
    cmp al, [alphabet + r14]
    jne .lookup
    jmp .append
.predict:
    movss xmm0, [logits]
    mov ecx, 1
.argmax:
    movss xmm1, [logits + rcx*4]
    comiss xmm1, xmm0
    jbe .next
    movaps xmm0, xmm1
    mov r14d, ecx
.next:
    inc ecx
    cmp ecx, V
    jb .argmax
    test r14d, r14d
    jz .done
.append:
    mov al, [alphabet + r14]
    mov [output + r13], al
    inc r13d
    cmp r13d, T
    jb .token
.done:
    mov byte [output + r13], 10
    lea eax, [r13 + 1]
    ret
.bad:
    xor eax, eax
    ret

; rdi = row-major matrix, rsi = vector, rdx = destination,
; ecx = input width (multiple of 4), r8d = output width.
gemv:
.row:
    xor eax, eax
    xorps xmm0, xmm0
.dot:
    movups xmm1, [rdi]
    movups xmm2, [rsi + rax*4]
    mulps xmm1, xmm2
    addps xmm0, xmm1
    add edi, 16
    add eax, 4
    cmp eax, ecx
    jb .dot
    movhlps xmm1, xmm0
    addps xmm0, xmm1
    movaps xmm1, xmm0
    shufps xmm1, xmm1, 1
    addss xmm0, xmm1
    movss [rdx], xmm0
    add edx, 4
    dec r8d
    jnz .row
    ret

; Separate writable scratch region. No initialized data or executable code here.
absolute scratch
keys:       resd T*D
values:     resd T*D
scores:     resd T
query:      resd D
x:          resd D
hidden:     resd 2*D
residual:   resd D
logits:     resd V
output:     resb T+1
scratch_end:
