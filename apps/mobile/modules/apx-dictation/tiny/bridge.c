#include <jni.h>
#include <string.h>
#include "tinyasr.h"

#define API(name) Java_dev_apx_dictation_Tiny_##name

JNIEXPORT jlong JNICALL API(load)(JNIEnv *env, jobject self, jstring pack, jstring vad) {
    const char *a = (*env)->GetStringUTFChars(env, pack, NULL);
    if (!a) return 0;
    const char *b = (*env)->GetStringUTFChars(env, vad, NULL);
    tinyasr_models *models = b ? tinyasr_load_file(a, b, NULL, 0) : NULL;
    if (b) (*env)->ReleaseStringUTFChars(env, vad, b);
    (*env)->ReleaseStringUTFChars(env, pack, a);
    return (jlong)models;
}

JNIEXPORT jlong JNICALL API(open)(JNIEnv *env, jobject self, jlong models, jstring lang) {
    const char *code = (*env)->GetStringUTFChars(env, lang, NULL);
    if (!code) return 0;
    tinyasr_session *s = tinyasr_session_new((tinyasr_models *)models, code, NULL, 4, 0, NULL, 0);
    (*env)->ReleaseStringUTFChars(env, lang, code);
    return (jlong)s;
}

JNIEXPORT jbyteArray JNICALL API(read)(JNIEnv *env, jobject self, jlong ptr, jshortArray frame) {
    tinyasr_session *s = (tinyasr_session *)ptr;
    const char *json;
    if (frame) {
        jshort samples[320];
        float pcm[320];
        if ((*env)->GetArrayLength(env, frame) != 320) return NULL;
        (*env)->GetShortArrayRegion(env, frame, 0, 320, samples);
        if ((*env)->ExceptionCheck(env)) return NULL;
        for (int i = 0; i < 320; ++i) pcm[i] = samples[i] / 32768.f;
        json = tinyasr_session_push(s, pcm, 320);
    } else {
        json = tinyasr_session_finish(s);
    }
    // Standard UTF-8, not JNI modified UTF-8. Rust owns the result until the next call.
    if (!json) return NULL;
    jsize size = (jsize)strlen(json);
    jbyteArray result = (*env)->NewByteArray(env, size);
    if (result) (*env)->SetByteArrayRegion(env, result, 0, size, (const jbyte *)json);
    return result;
}

JNIEXPORT void JNICALL API(closeSession)(JNIEnv *env, jobject self, jlong ptr) {
    tinyasr_session_free((tinyasr_session *)ptr);
}

JNIEXPORT void JNICALL API(unload)(JNIEnv *env, jobject self, jlong models) {
    tinyasr_free((tinyasr_models *)models);
}
