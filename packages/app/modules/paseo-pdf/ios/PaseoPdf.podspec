Pod::Spec.new do |s|
  s.name           = 'PaseoPdf'
  s.version        = '0.1.0'
  s.summary        = 'Offline single-page PDF rendering for Paseo'
  s.license        = 'Apache-2.0'
  s.author         = 'korsyn.<div>'
  s.homepage       = 'https://korsyn.net/'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.4'
  s.source         = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'PDFKit', 'CoreGraphics'
  s.source_files   = '*.swift'
end
