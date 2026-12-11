#import <AppKit/AppKit.h>
#include <errno.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
    char executable[PATH_MAX];
    uint32_t size = sizeof executable;
    if (_NSGetExecutablePath(executable, &size) != 0) return 1;
    char *end = strrchr(executable, '/');
    if (end == NULL) return 1;
    *end = '\0';

    char script[PATH_MAX];
    int length = snprintf(script, sizeof script, "%s/../Resources/launch-roguescientist", executable);
    if (length < 0 || length >= (int)sizeof script) return 1;
    @autoreleasepool {
        if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
            setenv("ROGUESCIENTIST_REDUCE_MOTION", "1", 1);
        }
    }
    argv[0] = script;
    execv(script, argv);
    fprintf(stderr, "Rogue Scientist could not start: %s\n", strerror(errno));
    return 1;
}
