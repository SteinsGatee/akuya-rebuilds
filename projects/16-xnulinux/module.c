// SPDX-License-Identifier: GPL-2.0
#include <linux/cred.h>
#include <linux/fs.h>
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
};

static int dw_open(struct inode *inode, struct file *file)
{
    struct session *s = kzalloc(sizeof(*s), GFP_KERNEL);
    if (!s)
        return -ENOMEM;
    mutex_init(&s->lock);
    file->private_data = s;
    return 0;
}

static int dw_release(struct inode *inode, struct file *file)
{
    kfree(file->private_data);
    return 0;
}

static long dw_ioctl(struct file *file, unsigned int cmd, unsigned long arg)
{
    struct session *s = file->private_data;
    struct dw_host host;
    struct dw_frame frame;
    struct timespec64 now;
    void __user *user = (void __user *)arg;

    if (cmd != DW_TRAP)
        return -ENOTTY;
    if (copy_from_user(&frame, user, sizeof(frame)))
        return -EFAULT;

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
    mutex_lock(&s->lock);
    dw_dispatch(&s->task, &frame, &host);
    mutex_unlock(&s->lock);
    return copy_to_user(user, &frame, sizeof(frame)) ? -EFAULT : 0;
}

static const struct file_operations dw_ops = {
    .owner = THIS_MODULE,
    .open = dw_open,
    .release = dw_release,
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
