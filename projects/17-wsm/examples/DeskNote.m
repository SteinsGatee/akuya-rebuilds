// A native AppKit program. Every button invokes a method in this executable.
// The same binary is used in the native and emulated tests.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static NSTextField *field, *status;
static NSButton *trim;
static const char *filename = "desknote.txt";

static NSString *string(const char *s) {
    return [NSString stringWithUTF8String:s];
}
static void message(const char *text) {
    [status setStringValue:string(text)];
}

static int read_input(char text[512]) {
    const char *input = [[field stringValue] UTF8String];
    size_t n = strlen(input);
    if (n > 511) {
        message("最多输入 511 个 UTF-8 字节");
        return 0;
    }
    if ([trim state] == NSControlStateValueOn) {
        while (n && *input == ' ') { ++input; --n; }
        while (n && input[n-1] == ' ') --n;
    }
    memcpy(text, input, n);
    text[n] = 0;
    return 1;
}

static void save_note(id self, SEL action, id sender) {
    char text[512];
    if (!read_input(text)) return;
    int fd = open(filename, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (fd < 0) { message("无法打开便签"); return; }
    size_t n = strlen(text);
    ssize_t written = write(fd, text, n);
    int close_status = close(fd);
    if (written != (ssize_t)n || close_status) { message("写入失败"); return; }
    [field setStringValue:string(text)];
    message("已保存");
}

static void load_note(id self, SEL action, id sender) {
    int fd = open(filename, O_RDONLY);
    if (fd < 0) { message("还没有保存的便签"); return; }
    char text[512];
    ssize_t count = read(fd, text, sizeof(text));
    close(fd);
    if (count < 0 || count >= (ssize_t)sizeof(text)) { message("便签过长或读取失败"); return; }
    text[count] = 0;
    NSString *value = string(text);
    if (!value) { message("请使用 UTF-8 文本"); return; }
    [field setStringValue:value];
    message("已读回");
}

static void uppercase(id self, SEL action, id sender) {
    char text[512];
    if (!read_input(text)) return;
    for (size_t i=0; text[i]; ++i) {
        if (text[i]>='a' && text[i]<='z') text[i]-='a'-'A';
    }
    [field setStringValue:string(text)];
    message("已转换英文字母");
}

static void clear_note(id self, SEL action, id sender) {
    [field setStringValue:string("")];
    message("已清空输入，保存的内容仍在");
}

static BOOL close_app(id self, SEL action, id app) { return YES; }

static NSTextField *label(NSView *view, const char *value, NSRect frame, NSInteger tag) {
    NSTextField *control = [NSTextField labelWithString:string(value)];
    [control setFrame:frame];
    [control setTag:tag];
    [view addSubview:control];
    return control;
}

static NSButton *button(NSView *view, id controller, SEL action,
                        const char *title, NSInteger tag, CGFloat x) {
    NSButton *control = [NSButton buttonWithTitle:string(title) target:controller action:action];
    [control setFrame:NSMakeRect(x, 62, 112, 36)];
    [control setTag:tag];
    [view addSubview:control];
    return control;
}

static void snapshot(void) {
    printf("%s\t%s\n", [[field stringValue] UTF8String], [[status stringValue] UTF8String]);
}

int main(int argc, char **argv) {
    @autoreleasepool {
        BOOL verify = argc > 1 && !strcmp(argv[1], "--verify");
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:verify ? NSApplicationActivationPolicyProhibited : NSApplicationActivationPolicyRegular];
        Class actions = objc_allocateClassPair([NSObject class], "DeskActions", 0);
        SEL save = sel_registerName("saveNote:");
        SEL load = sel_registerName("loadNote:");
        SEL upper = sel_registerName("uppercase:");
        SEL clear = sel_registerName("clearNote:");
        class_addMethod(actions, save, (IMP)save_note, "v@:@");
        class_addMethod(actions, load, (IMP)load_note, "v@:@");
        class_addMethod(actions, upper, (IMP)uppercase, "v@:@");
        class_addMethod(actions, clear, (IMP)clear_note, "v@:@");
        class_addMethod(actions, sel_registerName("applicationShouldTerminateAfterLastWindowClosed:"),
                        (IMP)close_app, "c@:@");
        objc_registerClassPair(actions);
        id controller = [[actions alloc] init];
        [app setDelegate:controller];

        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,552,312)
            styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable
            backing:NSBackingStoreBuffered defer:NO];
        [window setTitle:string("DeskNote")];
        NSView *view = [window contentView];
        [label(view, "今天的便签", NSMakeRect(30,244,490,38), 1)
            setFont:[NSFont boldSystemFontOfSize:24]];
        label(view, "输入一行文字，按回车保存。", NSMakeRect(30,211,490,24), 2);
        field = [[NSTextField alloc] initWithFrame:NSMakeRect(30,157,492,38)];
        [field setPlaceholderString:string("写下想记住的事")];
        [field setFont:[NSFont systemFontOfSize:17]];
        [field setTag:10];
        [field setTarget:controller];
        [field setAction:save];
        [view addSubview:field];

        trim = [NSButton checkboxWithTitle:string("自动去除首尾空格") target:nil action:NULL];
        [trim setState:NSControlStateValueOn];
        [trim setFrame:NSMakeRect(30,116,492,28)];
        [trim setTag:11];
        [view addSubview:trim];
        NSButton *saveButton = button(view, controller, save, "保存", 20, 30);
        [saveButton setKeyEquivalent:string("s")];
        NSButton *readButton = button(view, controller, load, "读回", 21, 157);
        NSButton *upperButton = button(view, controller, upper, "转大写", 22, 284);
        NSButton *clearButton = button(view, controller, clear, "清空", 23, 411);
        status = label(view, "等待输入", NSMakeRect(30,19,492,28), 30);
        if (verify) {
            [field setStringValue:string("  orbit 星桥  ")];
            [field sendAction:[field action] to:[field target]]; snapshot();
            [upperButton performClick:nil]; snapshot();
            [saveButton performClick:nil]; snapshot();
            [clearButton performClick:nil]; snapshot();
            [readButton performClick:nil]; snapshot();
            [trim setState:NSControlStateValueOff];
            [field setStringValue:string("  no trim  ")];
            [saveButton performClick:nil]; snapshot();
            [clearButton performClick:nil];
            [readButton performClick:nil]; snapshot();
            return 0;
        }
        [window center];
        [window makeKeyAndOrderFront:nil];
        [window makeFirstResponder:field];
        [app activate];
        [app run];
    }
    return 0;
}
