# 사진집사 코드 줄이기(R8) 규칙.
# 앱 자체 코드(웹 화면과 이어진 JavascriptInterface 함수 포함)는 지우거나 이름을 바꾸지 않는다.
# 라이브러리(애드몹, Media3 등)는 각자 넣어 둔 규칙대로 줄어든다.
-keep class com.habitmonster.photosok.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface,*Annotation*

# 오류 보고에서 몇 번째 줄인지 보이게
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
