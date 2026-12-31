// SPDX-License-Identifier: GPL-2.0
#include <linux/fs.h>
#include <linux/miscdevice.h>
#include <linux/module.h>
#include <linux/mutex.h>
#include <linux/sched.h>
#include "queue.inc"

struct ak_session {
    struct mutex lock;
    struct ak_queue queue;
};

static int ak_open(struct inode *inode, struct file *file)
{
    struct ak_session *s = kzalloc(sizeof(*s), GFP_KERNEL);
    if (!s)
        return -ENOMEM;
    mutex_init(&s->lock);
    file->private_data = s;
    return 0;
}

static int ak_release(struct inode *inode, struct file *file)
{
    struct ak_session *s = file->private_data;
    ak_dispose(&s->queue);
    kfree(s);
    return 0;
}

static long ak_ioctl(struct file *file, unsigned int op, unsigned long arg)
{
    struct ak_session *s = file->private_data;
    struct ak_request request;
    void __user *data = (void __user *)arg;
    int status;

    if (op != AK_IO)
        return -ENOTTY;
    if (copy_from_user(&request, data, sizeof(request)))
        return -EFAULT;
    mutex_lock(&s->lock);
    status = ak_execute(&s->queue, &request);
    mutex_unlock(&s->lock);
    if (status)
        return status;
    return copy_to_user(data, &request, sizeof(request)) ? -EFAULT : 0;
}

static const struct file_operations ak_ops = {
    .owner = THIS_MODULE,
    .open = ak_open,
    .release = ak_release,
    .unlocked_ioctl = ak_ioctl,
};

static struct miscdevice ak_device = {
    .minor = MISC_DYNAMIC_MINOR,
    .name = "akgpu",
    .mode = 0600,
    .fops = &ak_ops,
};
module_misc_device(ak_device);
MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Software GPU command ring with per-session virtual buffers");
