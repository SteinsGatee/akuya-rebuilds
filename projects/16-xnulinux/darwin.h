// SPDX-License-Identifier: GPL-2.0
#ifndef AK_DARWIN_H
#define AK_DARWIN_H
#ifdef __KERNEL__
#include <linux/ioctl.h>
#include <linux/types.h>
typedef u8 dw_byte;
typedef u32 dw_word;
typedef u64 dw_long;
#else
#include <stdint.h>
#ifndef _WIN32
#include <sys/ioctl.h>
#endif
typedef uint8_t dw_byte;
typedef uint32_t dw_word;
typedef uint64_t dw_long;
#endif

/* User/kernel boundary. Guest pointers are offsets in mem, zero means NULL. */
struct dw_frame {
    dw_long x[8];
    dw_long x16;
    dw_word carry;
    dw_word mapped_size;
    dw_byte mem[1024];
};

#define DW_TRAP _IOWR('D', 1, struct dw_frame)
#define DW_PORTS 8
#define DW_DEPTH 4
#define DW_MSG_MAX 256
#define DW_TASK 0x103
#define DW_MEM_SIZE 65536
#define DW_FILE_MAX (1024u * 1024u)
#define DW_FILES 8
#define DW_DESCRIPTORS 16
#define DW_REGIONS 16
#define DW_VM_BUDGET (32u * 1024u * 1024u)

struct dw_host {
    dw_word pid, ppid, uid, euid, gid, egid, page_size, ncpu;
    dw_long seconds, usec, monotonic_ns;
};

struct dw_header {
    dw_word bits, size, remote, local, voucher, id;
};

struct dw_message {
    dw_word size;
    dw_byte bytes[DW_MSG_MAX];
};

struct dw_port {
    dw_word name, sends, first, count, sequence, made;
    struct dw_message messages[DW_DEPTH];
};

struct dw_node {
    char name[96];
    dw_word size, refs, capacity;
    dw_byte *data;
};

struct dw_open_file {
    dw_word node, flags, position, refs;
};

struct dw_region {
    dw_long address;
    dw_word bytes, protection, maximum;
};

struct dw_task {
    dw_word serial;
    struct dw_port ports[DW_PORTS];
    struct dw_node files[DW_FILES];
    struct dw_open_file opened[DW_DESCRIPTORS];
    dw_word descriptors[DW_DESCRIPTORS];
    struct dw_region regions[DW_REGIONS];
};

void dw_dispose(struct dw_task *task);
void dw_dispatch(struct dw_task *task, struct dw_frame *frame, const struct dw_host *host);
#endif
