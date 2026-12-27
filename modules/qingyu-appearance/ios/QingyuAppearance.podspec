Pod::Spec.new do |s|
  s.name = 'QingyuAppearance'
  s.version = '1.0.0'
  s.summary = 'System app icon selection for 晴语'
  s.author = 'LumiTalk'
  s.license = { :type => 'Proprietary' }
  s.homepage = 'https://github.com/maobukeai/lumitalk'
  s.source = { :path => '.' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.frameworks = 'UIKit'
end
