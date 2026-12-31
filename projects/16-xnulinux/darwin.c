// SPDX-License-Identifier: GPL-2.0
#include "darwin.h"
#ifdef __KERNEL__
#include <linux/string.h>
#else
#include <string.h>
#endif

/* These are Darwin status codes, independent of the host's errno values. */
enum {
    K_ADDRESS = 1, K_PROTECTION = 2, K_NO_SPACE = 3, K_ARGUMENT = 4, K_NAME = 15, K_TASK = 16, K_RIGHT = 17,
    SEND_DATA = 0x10000002, SEND_DEST = 0x10000003, SEND_TIMEOUT = 0x10000004,
    SEND_RIGHT = 0x1000000a, SEND_HEADER = 0x10000010, SEND_OPTIONS = 0x10000013,
    RECV_NAME = 0x10004002, RECV_TIMEOUT = 0x10004003,
    RECV_LARGE = 0x10004004, RECV_DATA = 0x10004008,
    D_EPERM = 1, D_ENOENT = 2, D_ENOMEM = 12, D_EFAULT = 14,
    D_EINVAL = 22, D_ENOSYS = 78, D_EBADF = 9, D_EEXIST = 17,
    D_EMFILE = 24, D_EFBIG = 27, D_ENOSPC = 28, D_ENAMETOOLONG = 63
};

static void *guest(struct dw_frame *f, dw_long offset, dw_long len)
{
    if (offset == 0 || offset >= sizeof(f->mem) || len > sizeof(f->mem) - offset)
        return NULL;
    return &f->mem[offset];
}

#include "services.inc"

static struct dw_port *port_for(struct dw_task *t, dw_word name)
{
    unsigned int i;

    for (i = 0; i < DW_PORTS; i++)
        if (name && t->ports[i].name == name)
            return &t->ports[i];
    return NULL;
}

static dw_word allocate(struct dw_task *t)
{
    unsigned int i;

    for (i = 0; i < DW_PORTS; i++) {
        if (!t->ports[i].name) {
            t->serial = t->serial % 0x00ffffff + 1;
            t->ports[i].name = (t->serial << 8) | (0x10 + i);
            return t->ports[i].name;
        }
    }
    return 0;
}

static dw_word send_message(struct dw_task *t, struct dw_frame *f)
{
    struct dw_header h;
    struct dw_port *port;
    struct dw_message *slot;
    dw_long size = f->x[2];
    void *input = guest(f, f->x[0], size);

    if (!input || size < sizeof(h) || size > DW_MSG_MAX || (size & 3))
        return SEND_DATA;
    memcpy(&h, input, sizeof(h));
    if (h.local || h.voucher || (h.bits != 19 && h.bits != 20))
        return SEND_HEADER;  /* inline COPY_SEND or MAKE_SEND only */
    port = port_for(t, h.remote);
    if (!port)
        return SEND_DEST;
    if (h.bits == 19 && !port->sends)
        return SEND_RIGHT;
    if (port->count == DW_DEPTH)
        return SEND_TIMEOUT;
    slot = &port->messages[(port->first + port->count) % DW_DEPTH];
    port->count++;
    if (h.bits == 20) port->made++;
    slot->size = size;
    memcpy(slot->bytes, input, size);
    h.size = size;
    h.local = h.remote;
    h.remote = 0;
    h.bits = 17 << 8; /* received local right: MACH_MSG_TYPE_PORT_SEND */
    memcpy(slot->bytes, &h, sizeof(h));
    return 0;
}

static dw_word recv_message(struct dw_task *t, struct dw_frame *f)
{
    struct dw_port *port = port_for(t, f->x[4]);
    struct dw_message *slot;
    dw_word trailer[] = {0, 8};
    dw_byte *output = guest(f, f->x[0], f->x[3]);

    if (!port)
        return RECV_NAME;
    if (!output)
        return RECV_DATA;
    if (!port->count)
        return RECV_TIMEOUT;
    slot = &port->messages[port->first];
    if (slot->size + sizeof(trailer) > f->x[3]) {
        if ((f->x[1] & 4) && f->x[3] >= sizeof(struct dw_header))
            memcpy(output + sizeof(dw_word), &slot->size, sizeof(slot->size));
        return RECV_LARGE;
    }
    memcpy(output, slot->bytes, slot->size);
    memcpy(output + slot->size, trailer, sizeof(trailer));
    port->first = (port->first + 1) % DW_DEPTH;
    port->count--;
    port->sequence++;
    return 0;
}

static dw_word mach(struct dw_task *t, struct dw_frame *f, int number, const struct dw_host *host)
{
    dw_long *x = f->x;
    struct dw_port *port;
    dw_word result;
    void *output;

    switch (number) {
    case -10: case -12: case -14: case -15:
        return vm_request(t, f, number, host->page_size);
    case -40: {
        dw_word words[10] = {0};
        dw_word available, needed = x[2] == 1 ? 1 : 10;
        void *count = guest(f, x[4], sizeof(available));
        if (x[0] != DW_TASK) return K_TASK;
        port = port_for(t, x[1]);
        if (!port) return K_NAME;
        output = guest(f, x[3], needed * sizeof(dw_word));
        if (!count || !output || (x[2]!=1 && x[2]!=2)) return K_ARGUMENT;
        memcpy(&available,count,sizeof(available));
        if (available < needed) return K_ARGUMENT;
        if (needed == 1) words[0] = DW_DEPTH;
        else {
            words[1] = port->sequence;
            words[2] = port->made;
            words[3] = DW_DEPTH;
            words[4] = port->count;
            words[6] = !!port->sends;
        }
        memcpy(output, words, needed * sizeof(dw_word));
        memcpy(count, &needed, sizeof(needed));
        return 0;
    }
    case -26: return allocate(t);  /* mach_reply_port */
    case -27: return 0x203;       /* thread_self */
    case -28: return DW_TASK;     /* task_self */
    case -29: return 0x303;       /* host_self */
    case -89: {                   /* mach_timebase_info */
        const dw_word ratio[] = {1, 1};
        output = guest(f, x[0], sizeof(ratio));
        if (!output)
            return K_ARGUMENT;
        memcpy(output, ratio, sizeof(ratio));
        return 0;
    }
    case -31:                     /* mach_msg, nonblocking, inline data */
        if ((x[1] & ~0x117ULL) || !(x[1] & 3) || x[5] || x[6])
            return SEND_OPTIONS;
        if (x[1] & 1) {
            result = send_message(t, f);
            if (result)
                return result;
        }
        return (x[1] & 2) ? recv_message(t, f) : 0;
    case -16:                     /* allocate a receive right */
        if (x[0] != DW_TASK)
            return K_TASK;
        output = guest(f, x[2], sizeof(result));
        if (x[1] != 1 || !output)
            return K_ARGUMENT;
        result = allocate(t);
        if (!result)
            return K_NO_SPACE;
        memcpy(output, &result, sizeof(result));
        return 0;
    case -18:                     /* deallocate one send right */
    case -19:                     /* remove the receive right */
    case -21:                     /* insert a send right */
        if (x[0] != DW_TASK)
            return K_TASK;
        port = port_for(t, x[1]);
        if (!port)
            return K_NAME;
        if (number == -18) {
            if (!port->sends)
                return K_RIGHT;
            port->sends--;
        } else if (number == -19) {
            if (x[2] != 1 || (int)x[3] != -1)
                return K_ARGUMENT;
            memset(port, 0, sizeof(*port));
        } else {
            if (x[1] != x[2] || x[3] != 20 || port->sends == 0xffff)
                return K_ARGUMENT;
            port->sends++;
            port->made++;
        }
        return 0;
    default:
        return K_ARGUMENT;
    }
}

static dw_word sysctl_read(struct dw_frame *f, const struct dw_host *host)
{
    dw_word key[2];
    dw_long length, requested;
    void *keyptr = guest(f, f->x[0], sizeof(key));
    void *sizeptr = guest(f, f->x[3], sizeof(length));
    const void *value;

    if (f->x[1] != 2)
        return D_EINVAL;
    if (f->x[4] || f->x[5])
        return D_EPERM;
    if (!keyptr || !sizeptr)
        return D_EFAULT;
    memcpy(key, keyptr, sizeof(key));
    if (key[0] == 1 && key[1] == 1) {
        value = "Darwin";
        length = sizeof("Darwin");
    } else if (key[0] == 6 && key[1] == 1) {
        value = "arm64";
        length = sizeof("arm64");
    } else if (key[0] == 6 && key[1] == 3) {
        value = &host->ncpu;
        length = sizeof(host->ncpu);
    } else if (key[0] == 6 && key[1] == 7) {
        value = &host->page_size;
        length = sizeof(host->page_size);
    } else {
        return D_ENOENT;
    }
    memcpy(&requested, sizeptr, sizeof(requested));
    memcpy(sizeptr, &length, sizeof(length));
    if (f->x[2]) {
        void *dest = guest(f, f->x[2], length);
        if (requested < length)
            return D_ENOMEM;
        if (!dest)
            return D_EFAULT;
        memcpy(dest, value, length);
    }
    return 0;
}

void dw_dispatch(struct dw_task *task, struct dw_frame *f, const struct dw_host *host)
{
    int trap = (int)f->x16;
    dw_word status = 0;
    dw_long result = 0;

    f->carry = 0;
    f->mapped_size = 0;
    if (trap < 0) {
        f->x[0] = mach(task, f, trap, host);
        return;
    }
    switch (trap) {
    case 3: case 4: case 5: case 6: case 10: case 33: case 41: case 90:
    case 92: case 95: case 128: case 199: case 201:
        status = filesystem(task, f, trap, &result);
        break;
    case 20: result = host->pid; break;
    case 24: result = host->uid; break;
    case 25: result = host->euid; break;
    case 39: result = host->ppid; break;
    case 43: result = host->egid; break;
    case 47: result = host->gid; break;
    case 116: {
        dw_long tv[2] = {host->seconds, host->usec};
        void *time = guest(f, f->x[0], sizeof(tv));
        void *ticks = guest(f, f->x[2], sizeof(host->monotonic_ns));
        if ((f->x[0] && !time) || (f->x[2] && !ticks)) {
            status = D_EFAULT;
        } else if (f->x[1]) {
            status = D_EINVAL;
        } else {
            if (time)
                memcpy(time, tv, sizeof(tv));
            if (ticks)
                memcpy(ticks, &host->monotonic_ns, sizeof(host->monotonic_ns));
        }
        break;
    }
    case 202: status = sysctl_read(f, host); break;
    default: status = D_ENOSYS;
    }
    f->carry = !!status;
    f->x[0] = status ? status : result;
}
