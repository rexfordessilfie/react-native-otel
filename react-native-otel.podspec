require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "react-native-otel"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"] || "https://github.com/rexfordessilfie/react-native-otel"
  s.license      = package["license"] || "MIT"
  s.authors      = package["author"] || { "react-native-otel" => "" }

  s.platforms    = { :ios => "13.4" }
  s.source       = { :git => "https://github.com/rexfordessilfie/react-native-otel.git", :tag => "v#{s.version}" }

  # Optional native crash-capture module. The pure-JS SDK works without it; this
  # native code is only compiled when the package is autolinked into a bare /
  # prebuilt app.
  s.source_files = "ios/**/*.{h,m,mm}"

  # React-Core (old arch) + full new-arch dependencies when available.
  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"
  end
end
