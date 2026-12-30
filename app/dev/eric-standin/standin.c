/*
 * A stand-in for ERiC: our own few lines behind the function names of its public interface, so that CI
 * can prove that the app finds, loads and calls a library a person brought (#172). ERiC itself must not
 * be in this repository or its CI (licence § 4). It knows no tax rule, and it refuses to send.
 *
 * Like the real one it loads its plugins from the folder it is given and writes a log file.
 */

#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define OK 0
#define FAILED 610001001
#define SEND 4u /* EricFlags.SENDE in packages/eric/src/types.ts */

typedef struct {
    char *text;
} Buffer;

static char plugins[4096];
static char log_file[4096];

static int put(Buffer *b, const char *text) {
    if (!b) return OK;
    free(b->text);
    b->text = strdup(text);
    return OK;
}

static int note(const char *line) {
    FILE *f = fopen(log_file, "a");
    if (!f) return 0;
    fprintf(f, "%s\n", line);
    return fclose(f) == 0;
}

static int has_plugin(const char *name) {
    char path[8192];
    snprintf(path, sizeof path, "%s/lib%s.so", plugins, name);
    return dlopen(path, RTLD_NOW) != NULL;
}

int EricInitialisiere(const char *plugin_path, const char *log_path) {
    snprintf(plugins, sizeof plugins, "%s", plugin_path);
    snprintf(log_file, sizeof log_file, "%s/eric.log", log_path);
    return has_plugin("commonData") && note("stand-in started") ? OK : FAILED;
}

int EricBeende(void) { return OK; }

void *EricRueckgabepufferErzeugen(void) { return calloc(1, sizeof(Buffer)); }

int EricRueckgabepufferFreigeben(void *handle) {
    if (handle) free(((Buffer *) handle)->text);
    free(handle);
    return OK;
}

const char *EricRueckgabepufferInhalt(void *handle) {
    const Buffer *b = handle;
    return b && b->text ? b->text : "";
}

int EricVersion(void *out) {
    return put(out, "<EricVersion><Bibliothek><Name>libericapi.so</Name>"
                    "<Produktversion>44.3.4.0</Produktversion></Bibliothek></EricVersion>");
}

int EricHoleFehlerText(int code, void *out) {
    (void) code;
    return put(out, "stand-in: failed");
}

int EricPruefeSteuernummer(const char *number) { return number && *number ? OK : FAILED; }
int EricPruefeIBAN(const char *iban) { return iban && *iban ? OK : FAILED; }
int EricCheckXML(const char *xml, const char *kind, void *out) {
    (void) xml, (void) kind, (void) out;
    return OK;
}

int EricBearbeiteVorgang(const char *data, const char *kind, unsigned int flags, const void *print,
                         const void *crypto, void *out, void *server) {
    (void) print, (void) crypto, (void) server;
    char name[256];
    snprintf(name, sizeof name, "check%s", kind);
    note(name);
    if (flags & SEND) return put(out, "the stand-in never sends"), FAILED;
    if (!has_plugin(name)) return put(out, "no such plugin"), FAILED;
    return data && strstr(data, "<Elster") ? OK : FAILED;
}

int EricGetHandleToCertificate(unsigned int *token, unsigned int *pin, const char *path) {
    (void) token, (void) pin, (void) path;
    return FAILED;
}
int EricDekodiereDaten(unsigned int token, const char *pin, const char *base64, void *buffer) {
    (void) token, (void) pin, (void) base64, (void) buffer;
    return FAILED;
}
int EricCloseHandleToCertificate(unsigned int token) {
    (void) token;
    return OK;
}
