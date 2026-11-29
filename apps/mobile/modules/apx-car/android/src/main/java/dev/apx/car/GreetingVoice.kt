package dev.apx.car

data class GreetingVoice(val language: String, val needsNetwork: Boolean, val installed: Boolean)

fun selectGreetingVoice(language: String, voices: List<GreetingVoice>): Int? =
  voices.indexOfFirst { it.language == language && !it.needsNetwork && it.installed }.takeIf { it >= 0 }
