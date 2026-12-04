Pod::Spec.new do |s|
  s.name           = 'WingbeatPresence'
  s.version        = '0.1.0'
  s.summary        = 'Background iBeacon monitoring and location for passive matching'
  s.description    = 'CLMonitor beacon conditions, live location updates and an on-disk event queue (docs/mobile-app-plan.md, Decision 5).'
  s.license        = 'AGPL-3.0-or-later'
  s.author         = 'Wingbeat'
  s.homepage       = 'https://wingbeat.dummthings.dev'
  # The app's floor; the module's own code needs iOS 17 and is behind #available.
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CoreLocation', 'CoreBluetooth'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
