// SPDX-License-Identifier: GPL-2.0
// Read-only PCI display/accelerator observer. Leave the active driver attached.
#include <linux/init.h>
#include <linux/module.h>
#include <linux/pci.h>
#include <linux/proc_fs.h>
#include <linux/seq_file.h>

static struct proc_dir_entry *entry;

static int aknv_show(struct seq_file *seq, void *unused)
{
    struct pci_dev *dev = NULL;
    int index;

    seq_puts(seq, "# bdf vendor device class revision gen lanes bar0..bar5_bytes\n");
    for_each_pci_dev(dev) {
        u16 status = 0;
        u8 cls = dev->class >> 16;

        if (cls != PCI_BASE_CLASS_DISPLAY && cls != 0x12)
            continue;
        if (pci_is_pcie(dev) &&
            pcie_capability_read_word(dev, PCI_EXP_LNKSTA, &status))
            status = 0;
        seq_printf(seq, "%s %04x %04x %06x %02x %u %u",
                   pci_name(dev), dev->vendor, dev->device, dev->class,
                   dev->revision, (unsigned int)(status & PCI_EXP_LNKSTA_CLS),
                   (unsigned int)((status & PCI_EXP_LNKSTA_NLW) >> 4));
        for (index = 0; index < PCI_STD_NUM_BARS; index++)
            seq_printf(seq, " %llu", (unsigned long long)pci_resource_len(dev, index));
        seq_putc(seq, '\n');
    }
    return 0;
}

static int __init aknv_init(void)
{
    entry = proc_create_single("aknv", 0444, NULL, aknv_show);
    return entry ? 0 : -ENOMEM;
}

static void __exit aknv_exit(void)
{
    proc_remove(entry);
}

module_init(aknv_init);
module_exit(aknv_exit);
MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Read-only PCI display and accelerator inventory for aknv");
