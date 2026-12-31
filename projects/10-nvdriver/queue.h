// SPDX-License-Identifier: GPL-2.0
#ifndef AK_QUEUE_H
#define AK_QUEUE_H
#ifdef __KERNEL__
#include <linux/ioctl.h>
#include <linux/types.h>
typedef u64 ak_u64;
typedef u32 ak_u32;
#else
#include <sys/ioctl.h>
#include <stdint.h>
typedef uint64_t ak_u64;
typedef uint32_t ak_u32;
#endif

/* Addresses are opaque handles in the high half and byte offsets in the low
   half. No command can map physical device memory or use a native pointer
   except the explicit user copy interface. */
enum ak_operation {
    AK_ALLOC=1, AK_RELEASE, AK_UPLOAD, AK_DOWNLOAD, AK_FILL32, AK_COPY,
    AK_ADD32, AK_MADD32, AK_SYNC, AK_STATS
};
#define AK_CAPACITY (32u * 1024u * 1024u)
#define AK_SLOTS 64u
#define AK_DEPTH 64u

struct ak_command {
    ak_u32 op, bytes;
    ak_u64 dest, source, other;
    ak_u32 factor, reserved;
};
struct ak_request {
    struct ak_command cmd;
    ak_u64 host;   /* Used only by synchronous AK_UPLOAD / AK_DOWNLOAD. */
    ak_u64 submitted, completed;
    ak_u32 live_bytes, queued;
};
#define AK_IO _IOWR('A', 20, struct ak_request)

#endif
