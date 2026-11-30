import Foundation
import AVFoundation
import AppKit
let url=URL(fileURLWithPath:CommandLine.arguments[1])
let asset=AVURLAsset(url:url)
let generator=AVAssetImageGenerator(asset:asset)
generator.appliesPreferredTrackTransform=true
for t in [2,8,14,20] {
 let cg=try generator.copyCGImage(at:CMTime(seconds:Double(t),preferredTimescale:600),actualTime:nil)
 let rep=NSBitmapImageRep(cgImage:cg)
 try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"qa/video-\(t).png"))
}
print("Duration: \(CMTimeGetSeconds(asset.duration))s; resolution: \(asset.tracks(withMediaType:.video).first!.naturalSize)")
