// SPDX-License-Identifier: GPL-2.0
/* Shared by the Linux device, software backend, and isolated unit tests. */
#include "queue.h"
#ifdef __KERNEL__
#include <linux/errno.h>
#include <linux/slab.h>
#include <linux/uaccess.h>
#include <linux/vmalloc.h>
#define ak_get(n) kvzalloc((n), GFP_KERNEL)
#define ak_put(p) kvfree(p)
#else
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#define ak_get(n) calloc(1, (n))
#define ak_put(p) free(p)
#endif

struct allocation {
    unsigned char *data;
    ak_u32 size, id;
};
struct ak_queue {
    struct allocation slots[AK_SLOTS];
    struct ak_command ring[AK_DEPTH];
    ak_u32 serial, live;
    ak_u64 submitted, completed;
};

static void *lookup(struct ak_queue *q, ak_u64 address, ak_u32 bytes)
{
    ak_u32 id = address >> 32, offset = (ak_u32)address;
    struct allocation *a = &q->slots[id % AK_SLOTS];
    if (!a->data || a->id != id || offset > a->size || bytes > a->size - offset)
        return NULL;
    return a->data + offset;
}

static int reserve(struct ak_queue *q, struct ak_command *c)
{
    unsigned int i;
    if (!c->bytes)
        return -EINVAL;
    if (c->bytes > AK_CAPACITY - q->live)
        return -ENOMEM;
    for (i = 0; i < AK_SLOTS; i++) {
        struct allocation *a;
        ak_u32 id = ++q->serial;
        if (!id)
            id = ++q->serial;
        a = &q->slots[id % AK_SLOTS];
        if (a->data)
            continue;
        a->data = ak_get(c->bytes);
        if (!a->data)
            return -ENOMEM;
        a->size = c->bytes;
        a->id = id;
        c->dest = ((ak_u64)id) << 32;
        q->live += a->size;
        return 0;
    }
    return -ENOSPC;
}

static int enqueue(struct ak_queue *q, const struct ak_command *c)
{
    if (q->submitted - q->completed == AK_DEPTH)
        return -EAGAIN;
    if (!c->bytes || !lookup(q, c->dest, c->bytes))
        return -EINVAL;
    if (c->op != AK_FILL32 && !lookup(q, c->source, c->bytes))
        return -EINVAL;
    if ((c->op == AK_ADD32 || c->op == AK_MADD32) && !lookup(q, c->other, c->bytes))
        return -EINVAL;
    if (c->op != AK_COPY && ((c->bytes | c->dest | c->source | c->other) & 3))
        return -EINVAL;
    q->ring[q->submitted % AK_DEPTH] = *c;
    q->submitted++;
    return 0;
}

static void finish_jobs(struct ak_queue *q)
{
    /* Release and all host copies drain the ring, so submitted handles remain
       live until the corresponding fence is complete. */
    while (q->completed < q->submitted) {
        struct ak_command *c = &q->ring[q->completed % AK_DEPTH];
        ak_u32 *d = lookup(q, c->dest, c->bytes);
        ak_u32 *s = lookup(q, c->source, c->bytes);
        ak_u32 *b = lookup(q, c->other, c->bytes);
        unsigned int j;
        if (c->op == AK_COPY) {
            memmove(d, s, c->bytes);
        } else if (c->op == AK_FILL32) {
            for (j=0; j<c->bytes/4; j++)
                d[j] = c->factor;
        } else {
            ak_u32 factor = c->op == AK_ADD32 ? 1 : c->factor;
            for (j=0; j<c->bytes/4; j++)
                d[j] = s[j]*factor + b[j];
        }
        q->completed++;
#ifdef __KERNEL__
        cond_resched();
#endif
    }
}

static int transfer(struct ak_queue *q, struct ak_request *req)
{
    const struct ak_command *c = &req->cmd;
    void *device;
    finish_jobs(q);
    device = lookup(q, c->op == AK_UPLOAD ? c->dest : c->source, c->bytes);
    if (!device || !req->host)
        return -EINVAL;
#ifdef __KERNEL__
    if (c->op == AK_UPLOAD)
        return copy_from_user(device, u64_to_user_ptr(req->host), c->bytes) ? -EFAULT : 0;
    return copy_to_user(u64_to_user_ptr(req->host), device, c->bytes) ? -EFAULT : 0;
#else
    if (c->op == AK_UPLOAD)
        memcpy(device, (void *)(uintptr_t)req->host, c->bytes);
    else
        memcpy((void *)(uintptr_t)req->host, device, c->bytes);
    return 0;
#endif
}

static int ak_execute(struct ak_queue *q, struct ak_request *req)
{
    struct ak_command *c = &req->cmd;
    int status = 0;
    switch (c->op) {
    case AK_ALLOC:
        status = reserve(q, c);
        break;
    case AK_RELEASE: {
        struct allocation *a = &q->slots[(c->dest >> 32) % AK_SLOTS];
        if ((ak_u32)c->dest || !lookup(q, c->dest, 1))
            return -EINVAL;
        finish_jobs(q);
        ak_put(a->data);
        q->live -= a->size;
        memset(a, 0, sizeof(*a));
        break;
    }
    case AK_UPLOAD:
    case AK_DOWNLOAD:
        status = transfer(q, req);
        break;
    case AK_FILL32:
    case AK_COPY:
    case AK_ADD32:
    case AK_MADD32:
        status = enqueue(q, c);
        break;
    case AK_SYNC:
        finish_jobs(q);
        break;
    case AK_STATS:
        break;
    default:
        return -EINVAL;
    }
    req->submitted = q->submitted;
    req->completed = q->completed;
    req->queued = q->submitted - q->completed;
    req->live_bytes = q->live;
    return status;
}

static void ak_dispose(struct ak_queue *q)
{
    unsigned int i;
    for (i=0; i<AK_SLOTS; i++)
        ak_put(q->slots[i].data);
}
