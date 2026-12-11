plugins {
    id("com.android.application") version "8.9.3" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
    // 사용 기록(파이어베이스). app/google-services.json 이 있을 때만 앱에 적용된다.
    id("com.google.gms.google-services") version "4.4.2" apply false
}
