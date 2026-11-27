// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "PlastinkaMac",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(name: "PlastinkaMac", targets: ["PlastinkaMac"])
    ],
    targets: [
        .executableTarget(
            name: "PlastinkaMac",
            path: "Sources/PlastinkaMac",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("Accelerate"),
                .linkedFramework("CoreMedia"),
                .linkedFramework("AVFoundation")
            ]
        )
    ]
)
