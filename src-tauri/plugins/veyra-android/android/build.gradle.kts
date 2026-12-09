import groovy.json.JsonSlurper

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

val discordSdkAar = layout.projectDirectory.file("libs/discord_partner_sdk.aar").asFile
val discordSdkAvailable = discordSdkAar.isFile
val repositoryRoot = rootProject.projectDir.resolve("../../..").canonicalFile
val appConfigFile = repositoryRoot.resolve("app.config.json")
val appConfig = JsonSlurper().parse(appConfigFile) as Map<*, *>
val discordConfig = appConfig["discord"] as? Map<*, *>
val discordApplicationId = discordConfig?.get("applicationId") as? String ?: ""

android {
    namespace = "io.github.princesahani.veyra.playback"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
        // VeyraBridge is called from native code, so R8 must not rename or drop it.
        consumerProguardFiles("consumer-rules.pro")
        buildConfigField("boolean", "DISCORD_SOCIAL_SDK_AVAILABLE", discordSdkAvailable.toString())
        buildConfigField("String", "DISCORD_APPLICATION_ID", "\"$discordApplicationId\"")

        if (discordSdkAvailable) {
            externalNativeBuild {
                cmake {
                    cppFlags += "-std=c++17"
                }
            }
        }
    }

    buildFeatures {
        buildConfig = true
        // Prefab exports discord_partner_sdk's CMake target from the local AAR.
        prefab = discordSdkAvailable
    }

    if (discordSdkAvailable) {
        externalNativeBuild {
            cmake {
                path = file("src/main/cpp/CMakeLists.txt")
                version = "3.22.1"
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.media:media:1.7.0")
    implementation(project(":tauri-android"))

    // The licensed binary is supplied locally for development and fetched from
    // Veyra's private SDK repository by the Android GitHub Actions workflow.
    if (discordSdkAvailable) {
        implementation(files(discordSdkAar))
    }
}
