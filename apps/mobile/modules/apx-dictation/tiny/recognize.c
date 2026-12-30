#include <stdio.h>
#include "tinyasr.h"

// A lab worker: raw mono PCM16 from stdin, one array of recognized words per line.
static void drain(tinyasr_file *file) {
    const char *words;
    while ((words = tinyasr_file_next(file))) puts(words);
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    char error[256] = {0};
    tinyasr_models *models = tinyasr_load_file("model", "vad", error, sizeof error);
    if (!models) {
        fprintf(stderr, "%s\n", error);
        return 1;
    }
    tinyasr_file *file = tinyasr_file_new(models, argv[1], 4, error, sizeof error);
    if (!file) {
        fprintf(stderr, "%s\n", error);
        tinyasr_free(models);
        return 1;
    }
    int16_t samples[4096];
    float pcm[4096];
    size_t n;
    while ((n = fread(samples, sizeof *samples, 4096, stdin))) {
        for (size_t i = 0; i < n; i++) pcm[i] = samples[i] / 32768.f;
        tinyasr_file_push(file, pcm, n);
        drain(file);
    }
    tinyasr_file_finish(file);
    drain(file);
    tinyasr_file_free(file);
    tinyasr_free(models);
    return ferror(stdin) || ferror(stdout);
}
