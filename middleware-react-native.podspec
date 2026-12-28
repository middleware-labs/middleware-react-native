require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))
folly_compiler_flags = '-DFOLLY_NO_CONFIG -DFOLLY_MOBILE=1 -DFOLLY_USE_LIBCPP=1 -Wno-comma -Wno-shorten-64-to-32'

Pod::Spec.new do |s|
  s.name         = "middleware-react-native"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"]
  s.license      = package["license"]
  s.authors      = package["author"]

  s.platforms    = { :ios => "13.0" }
  s.source       = { :git => "https://github.com/middleware-labs/middleware-react-native.git", :tag => "#{s.version}" }

  s.source_files = "ios/*.{h,m,mm,swift}"

  # Stable native SDK (2.1+ adds setNativeSession + exportRawSpans); brings
  # PLCrashReporter/DeviceKit/SwiftProtobuf/SWCompression transitively. 2.3.3 is
  # the first version without Reachability, whose missing module needed a
  # Podfile workaround under static libraries.
  s.dependency "MiddlewareRum", "~> 2.3.3"

  # React dependencies. `install_modules_dependencies` (react_native_pods.rb,
  # RN >= 0.71) wires the right pods for whichever architecture the host app
  # builds with, and tracks upstream renames — notably `React-Codegen` became
  # `ReactCodegen` in RN 0.75, so the old hand-rolled new-arch branch below
  # fails `pod install` on RN >= 0.75 (Expo SDK 52+) with
  # "Unable to find a specification for `React-Codegen`".
  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"

    # Don't install the dependencies when we run `pod install` in the old architecture.
    if ENV['RCT_NEW_ARCH_ENABLED'] == '1' then
      s.compiler_flags = folly_compiler_flags + " -DRCT_NEW_ARCH_ENABLED=1"
      s.pod_target_xcconfig    = {
          "HEADER_SEARCH_PATHS" => "\"$(PODS_ROOT)/boost\"",
          "OTHER_CPLUSPLUSFLAGS" => "-DFOLLY_NO_CONFIG -DFOLLY_MOBILE=1 -DFOLLY_USE_LIBCPP=1",
          "CLANG_CXX_LANGUAGE_STANDARD" => "c++17"
      }
      s.dependency "React-Codegen"
      s.dependency "RCT-Folly"
      s.dependency "RCTRequired"
      s.dependency "RCTTypeSafety"
      s.dependency "ReactCommon/turbomodule/core"
    end
  end
end
