# À sourcer : outils de build Android du projet.
T="$HOME/build/android-toolchain"
export JAVA_HOME="$T/jdk21" ANDROID_HOME="$T/sdk" ANDROID_SDK_ROOT="$T/sdk"
export PATH="$T/node24/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
