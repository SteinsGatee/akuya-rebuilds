// SPDX-License-Identifier: GPL-2.0
#include <linux/cred.h>
#include <linux/fs.h>
#include <linux/kfifo.h>
#include <linux/mm.h>
#include <linux/poll.h>
#include <linux/vmalloc.h>
#include <linux/miscdevice.h>
#include <linux/module.h>
#include <linux/mutex.h>
#include <linux/pid.h>
#include <linux/pid_namespace.h>
#include <linux/sched.h>
#include <linux/slab.h>
#include <linux/timekeeping.h>
#include <linux/uaccess.h>
#include "darwin.h"

struct session {
    struct dw_task task;
    struct mutex lock;
    wait_queue_head_t channel_events, port_events;
    atomic_t changed;
    DECLARE_KFIFO(bytes, unsigned char, 4096);
    void *shared;
};

static int dw_open(struct inode *inode, struct file *file)
{
    struct session *s = kvzalloc(sizeof(*s), GFP_KERNEL);
    if (!s)
        return -ENOMEM;
    s->shared = vmalloc_user(DW_MEM_SIZE);
    if (!s->shared) {
        kvfree(s);
        return -ENOMEM;
    }
    INIT_KFIFO(s->bytes);
    init_waitqueue_head(&s->channel_events);
    init_waitqueue_head(&s->port_events);
    atomic_set(&s->changed, 0);
    mutex_init(&s->lock);
    file->private_data = s;
    return 0;
}

static int dw_release(struct inode *inode, struct file *file)
{
    struct session *s = file->private_data;
    dw_dispose(&s->task);
    vfree(s->shared);
    kvfree(s);
    return 0;
}

static long dw_ioctl(struct file *file, unsigned int cmd, unsigned long arg)
{
    struct session *s = file->private_data;
    struct dw_host host;
    struct dw_frame *frame;
    long remaining = 0;
    int sequence;
    dw_long original;
    struct timespec64 now;
    void __user *user = (void __user *)arg;

    if (cmd != DW_TRAP)
        return -ENOTTY;
    frame = memdup_user(user, sizeof(*frame));
    if (IS_ERR(frame))
        return PTR_ERR(frame);
    original = frame->x[0];
    /* A timed receive can be retried without duplicating a send. */
    if ((int)frame->x16 == -31 && (frame->x[1] & 0x103) == 0x102 &&
        frame->x[5] && frame->x[5] <= 60000) {
        remaining = msecs_to_jiffies(frame->x[5]);
        frame->x[5] = 0;
    }

    ktime_get_real_ts64(&now);
    host = (struct dw_host) {
        .pid = task_tgid_vnr(current),
        .ppid = task_ppid_nr_ns(current, task_active_pid_ns(current)),
        .uid = from_kuid_munged(current_user_ns(), current_uid()),
        .euid = from_kuid_munged(current_user_ns(), current_euid()),
        .gid = from_kgid_munged(current_user_ns(), current_gid()),
        .egid = from_kgid_munged(current_user_ns(), current_egid()),
        .page_size = PAGE_SIZE, .ncpu = num_online_cpus(),
        .seconds = now.tv_sec, .usec = now.tv_nsec / 1000,
        .monotonic_ns = ktime_get_ns(),
    };
    for (;;) {
        mutex_lock(&s->lock);
        sequence = atomic_read(&s->changed);
        frame->x[0] = original;
        dw_dispatch(&s->task, frame, &host);
        if (((int)frame->x16 == -31 && (frame->x[1] & 1)) || (int)frame->x16 == -19) {
            atomic_inc(&s->changed);
            wake_up_interruptible(&s->port_events);
        }
        mutex_unlock(&s->lock);
        if (!remaining || frame->x[0] != 0x10004003)
            break;
        remaining = wait_event_interruptible_timeout(s->port_events,
            atomic_read(&s->changed) != sequence, remaining);
        if (remaining < 0) {
            kfree(frame);
            return remaining;
        }
        if (!remaining)
            break;
    }
    sequence = copy_to_user(user, frame, sizeof(*frame)) ? -EFAULT : 0;
    kfree(frame);
    return sequence;
}

static ssize_t dw_channel(struct file *file, char __user *buf, size_t len, bool writing)
{
    struct session *s = file->private_data;
    unsigned int copied = 0;
    int status;

    if (!len)
        return 0;
    for (;;) {
        if (mutex_lock_interruptible(&s->lock))
            return -ERESTARTSYS;
        if (writing ? !kfifo_is_full(&s->bytes) : !kfifo_is_empty(&s->bytes))
            break;
        mutex_unlock(&s->lock);
        if (file->f_flags & O_NONBLOCK)
            return -EAGAIN;
        status = wait_event_interruptible(s->channel_events,
            writing ? !kfifo_is_full(&s->bytes) : !kfifo_is_empty(&s->bytes));
        if (status)
            return status;
    }
    len = min_t(size_t, len, kfifo_size(&s->bytes));
    if (writing)
        status = kfifo_from_user(&s->bytes, buf, len, &copied);
    else
        status = kfifo_to_user(&s->bytes, buf, len, &copied);
    mutex_unlock(&s->lock);
    if (copied) {
        wake_up_interruptible(&s->channel_events);
        return copied;
    }
    return status;
}

static ssize_t dw_read(struct file *file, char __user *buf, size_t n, loff_t *offset)
{
    return dw_channel(file, buf, n, false);
}

static ssize_t dw_write(struct file *file, const char __user *buf, size_t n, loff_t *offset)
{
    return dw_channel(file, (char __user *)buf, n, true);
}

static __poll_t dw_poll(struct file *file, poll_table *wait)
{
    struct session *s = file->private_data;
    __poll_t ready = 0;

    poll_wait(file, &s->channel_events, wait);
    if (!kfifo_is_empty(&s->bytes))
        ready |= EPOLLIN | EPOLLRDNORM;
    if (!kfifo_is_full(&s->bytes))
        ready |= EPOLLOUT | EPOLLWRNORM;
    return ready;
}

static int dw_map(struct file *file, struct vm_area_struct *vma)
{
    struct session *s = file->private_data;
    if (vma->vm_pgoff || vma->vm_end - vma->vm_start > DW_MEM_SIZE ||
        !(vma->vm_flags & VM_SHARED) || (vma->vm_flags & VM_EXEC))
        return -EINVAL;
    return remap_vmalloc_range(vma, s->shared, 0);
}

static const struct file_operations dw_ops = {
    .owner = THIS_MODULE,
    .open = dw_open,
    .release = dw_release,
    .read = dw_read,
    .write = dw_write,
    .poll = dw_poll,
    .mmap = dw_map,
    .unlocked_ioctl = dw_ioctl,
};

static struct miscdevice dw_misc = {
    .minor = MISC_DYNAMIC_MINOR,
    .name = "akdarwin",
    .fops = &dw_ops,
    .mode = 0600,
};
module_misc_device(dw_misc);
MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Bounded Darwin ARM64 trap and Mach IPC subset");
