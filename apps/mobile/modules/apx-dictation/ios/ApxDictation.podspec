Pod::Spec.new do |s|
  s.name = 'ApxDictation'
  s.version = '1.0.0'
  s.summary = 'On-device dictation for APX chat'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'APX'
  s.homepage = 'https://apx.sh'
  s.platform = :ios, '16.4'
  s.source = { :git => 'https://github.com/agentprojectcontext/apx.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFoundation'
  s.source_files = '**/*.swift'
end
