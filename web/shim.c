// Lets the original idc source run in a browser. Two jobs:
//   1. stand in for the C library functions idc calls (print, read, allocate memory)
//   2. report each lexeme and each evaluation to the page, so it can draw them
#include "libc.h"
#include "../src/lex.h"

#define IMPORT(name) __attribute__((import_module("page"), import_name(name)))
#define EXPORT(name) __attribute__((export_name(name)))

IMPORT("write") void page_write(int fd, const char *text, int length);
IMPORT("exit") _Noreturn void page_exit(int code);
IMPORT("lexed") void page_lexed(lexeme *l, int start, int end);
IMPORT("enter") void page_enter(lexeme *node, lexeme *env);
IMPORT("leave") void page_leave(lexeme *node, lexeme *env, lexeme *result);

// ---- files ----
static FILE source = {0, 0, 0, 0}, out = {1, 0, 0, 0}, err = {2, 0, 0, 0};
FILE *const stdout = &out, *const stderr = &err;
FILE *fopen(const char *name, const char *mode) { (void)name; (void)mode; return &source; }
int fclose(FILE *f) { (void)f; return 0; }
int fgetc(FILE *f)
{
    if (f->position >= f->length)
        return EOF;
    return (unsigned char)f->text[f->position++];
}
int ungetc(int ch, FILE *f)
{
    if (ch != EOF && f->position > 0)
        f->position--;
    return ch;
}

// ---- memory: hand out the next free bytes. idc never gives any back. ----
extern unsigned char __heap_base;
static size_t top = 0;
static size_t limit = 256u << 20;
void *malloc(size_t size)
{
    if (!top)
        top = ((size_t)&__heap_base + 15) & ~15u;
    size = (size + 15) & ~15u;
    size_t pages = __builtin_wasm_memory_size(0), need = (top + size + 65535) >> 16;
    if (top + size > limit)
        return NULL;
    // Grow by at least 1 MB at a time.
    if (need > pages && __builtin_wasm_memory_grow(0, need - pages > 16 ? need - pages : 16) == (size_t)-1)
        return NULL;
    void *p = (void *)top;
    top += size;
    return p;
}
void *memcpy(void *to, const void *from, size_t n)
{
    char *a = to;
    const char *b = from;
    while (n--)
        *a++ = *b++;
    return to;
}
void *memset(void *to, int v, size_t n)
{
    char *a = to;
    while (n--)
        *a++ = (char)v;
    return to;
}
void *realloc(void *old, size_t size)
{
    char *p = malloc(size); // idc only ever grows a block by one byte
    if (p && old)
        memcpy(p, old, size - 1);
    return p;
}

// ---- text ----
int strcmp(const char *a, const char *b)
{
    while (*a && *a == *b)
        a++, b++;
    return (unsigned char)*a - (unsigned char)*b;
}
int isdigit(int c) { return c >= '0' && c <= '9'; }
int isalpha(int c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
int fscanf(FILE *f, const char *format, ...) // only ever called with "%d"
{
    (void)format;
    __builtin_va_list args;
    __builtin_va_start(args, format);
    const long long most = 0x7fffffffffffffffll;
    long long n = 0;
    int ch;
    while (isdigit(ch = fgetc(f)))
        n = n > (most - (ch - '0')) / 10 ? most : n * 10 + (ch - '0');
    ungetc(ch, f);
    *__builtin_va_arg(args, int *) = (int)n;
    __builtin_va_end(args);
    return 1;
}
int fprintf(FILE *f, const char *format, ...) // only %d, %s and %c
{
    __builtin_va_list args;
    __builtin_va_start(args, format);
    const char *run = format;
    for (; *format; format++)
    {
        if (*format != '%')
            continue;
        if (format > run)
            page_write(f->fd, run, format - run);
        format++;
        if (*format == 's')
        {
            const char *s = __builtin_va_arg(args, const char *);
            int n = 0;
            while (s[n])
                n++;
            page_write(f->fd, s, n);
        }
        else if (*format == 'c')
        {
            char c = (char)__builtin_va_arg(args, int);
            page_write(f->fd, &c, 1);
        }
        else
        {
            int v = __builtin_va_arg(args, int);
            unsigned u = v < 0 ? 0u - (unsigned)v : (unsigned)v;
            char digits[12];
            int i = 12;
            do
                digits[--i] = '0' + u % 10;
            while (u /= 10);
            if (v < 0)
                digits[--i] = '-';
            page_write(f->fd, digits + i, 12 - i);
        }
        run = format + 1;
    }
    if (format > run)
        page_write(f->fd, run, format - run);
    __builtin_va_end(args);
    return 0;
}
void exit(int code) { page_exit(code); }

// ---- reporting ----
lexeme *idc_lex(FILE *);
lexeme *idc_evaluate(lexeme *, lexeme *);
void skipWhiteSpace(FILE *);
int idc_main(int, char **);
static int tracing = 0;
static unsigned evaluations = 0;

lexeme *lex(FILE *file)
{
    skipWhiteSpace(file); // harmless to do twice; it tells us where the lexeme starts
    int start = file->position;
    lexeme *l = idc_lex(file);
    page_lexed(l, start, file->position);
    return l;
}
lexeme *evaluate(lexeme *node, lexeme *env)
{
    evaluations++;
    if (!tracing || !node)
        return idc_evaluate(node, env);
    page_enter(node, env);
    lexeme *result = idc_evaluate(node, env);
    if (tracing)
        page_leave(node, env, result);
    return result;
}

EXPORT("reserve") char *reserve(int n) { return malloc(n); }
EXPORT("trace") void set_trace(int on) { tracing = on; }
EXPORT("used") size_t used(void) { return top - (size_t)&__heap_base; }
EXPORT("evaluations") unsigned get_evaluations(void) { return evaluations; }
EXPORT("run") int run(const char *text, int length, int debug)
{
    char *argv[] = {"idcInterpreter", "program.idc", "--debug"};
    source.text = text;
    source.length = length;
    return idc_main(debug ? 3 : 2, argv);
}
