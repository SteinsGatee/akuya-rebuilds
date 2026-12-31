#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>

int main(int argc, char **argv)
{
    CFStringRef title = CFStringCreateWithCString(NULL, "纸条", kCFStringEncodingUTF8);
    CFStringRef body = CFStringCreateWithCString(NULL,
        argc > 1 ? argv[1] : "从 Mac 寄来的第一条消息。", kCFStringEncodingUTF8);
    CFOptionFlags answer = 0;
    SInt32 status = CFUserNotificationDisplayAlert(0, kCFUserNotificationNoteAlertLevel,
        NULL, NULL, NULL, title, body, NULL, NULL, NULL, &answer);
    CFRelease(body);
    CFRelease(title);
    if (!status && !answer)
        puts("Delivered.");
    return status || answer;
}
