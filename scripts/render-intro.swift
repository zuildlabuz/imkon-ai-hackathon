import Foundation
import AVFoundation
import AppKit
import CoreGraphics
import CoreText

let dest=CommandLine.arguments[1]
let W=1920,H=1080,fps:Int32=30,duration=24
let writer=try AVAssetWriter(outputURL:URL(fileURLWithPath:dest),fileType:.mp4)
let input=AVAssetWriterInput(mediaType:.video,outputSettings:[AVVideoCodecKey:AVVideoCodecType.h264,AVVideoWidthKey:W,AVVideoHeightKey:H,AVVideoCompressionPropertiesKey:[AVVideoAverageBitRateKey:8_000_000,AVVideoProfileLevelKey:AVVideoProfileLevelH264HighAutoLevel]])
let adapter=AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:input,sourcePixelBufferAttributes:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32ARGB,kCVPixelBufferWidthKey as String:W,kCVPixelBufferHeightKey as String:H,kCVPixelBufferCGImageCompatibilityKey as String:true,kCVPixelBufferCGBitmapContextCompatibilityKey as String:true])
writer.shouldOptimizeForNetworkUse=true
writer.add(input)
if !writer.startWriting(){print("Writer startup failed: \(String(describing:writer.error))");exit(1)};writer.startSession(atSourceTime:.zero)
guard adapter.pixelBufferPool != nil else {print("Video encoder unavailable: \(String(describing:writer.error))");exit(1)}
func color(_ r:CGFloat,_ g:CGFloat,_ b:CGFloat,_ a:CGFloat=1)->CGColor {CGColor(red:r,green:g,blue:b,alpha:a)}
let navy=color(0.95,0.98,1.0),lime=color(0.19,0.49,0.94),white=color(0.16,0.32,0.56),muted=color(0.40,0.54,0.70)
func text(_ c:CGContext,_ value:String,_ x:CGFloat,_ y:CGFloat,_ size:CGFloat,_ col:CGColor,_ bold:Bool=false) {
 let font=NSFont.systemFont(ofSize:size,weight:bold ? .semibold : .regular)
 let a=NSAttributedString(string:value,attributes:[.font:font,.foregroundColor:NSColor(cgColor:col)!])
 c.textPosition=CGPoint(x:x,y:y);CTLineDraw(CTLineCreateWithAttributedString(a),c)
}
func rounded(_ c:CGContext,_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat,_ r:CGFloat,_ col:CGColor){c.setFillColor(col);c.addPath(CGPath(roundedRect:CGRect(x:x,y:y,width:w,height:h),cornerWidth:r,cornerHeight:r,transform:nil));c.fillPath()}
let mascot = NSImage(contentsOfFile:"public/assets/guide-boy.webp")
var mascotRect=CGRect.zero
let mascotCG=mascot?.cgImage(forProposedRect:&mascotRect,context:nil,hints:nil)
let logo = NSImage(contentsOfFile:"public/brand/imkon-logo.png")
var logoRect=CGRect.zero
let logoCG=logo?.cgImage(forProposedRect:&logoRect,context:nil,hints:nil)
let subtitle=["Har bir insonning aytadigan gapi bor.","Gaplarni o‘qing. Ovozdan matnga.","Fikringizni yozing. Matndan ovozga.","Imkon AI — muloqotda teng imkoniyatlar."]
for i in 0..<(duration*Int(fps)) {
 while !input.isReadyForMoreMediaData {Thread.sleep(forTimeInterval:0.002)}
 var buffer:CVPixelBuffer?;CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault,adapter.pixelBufferPool!,&buffer)
 guard let b=buffer else {fatalError("No pixel buffer")}
 CVPixelBufferLockBaseAddress(b,[])
 let c=CGContext(data:CVPixelBufferGetBaseAddress(b),width:W,height:H,bitsPerComponent:8,bytesPerRow:CVPixelBufferGetBytesPerRow(b),space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipFirst.rawValue)!
 let t=Double(i)/Double(fps),phase=min(3,Int(t/6)),local=t-Double(phase)*6
 c.setFillColor(navy);c.fill(CGRect(x:0,y:0,width:W,height:H))
 let gradient=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:[color(0.66,0.85,1.0,0.8),color(0.95,0.98,1.0,0)] as CFArray,locations:[0,1])!
 c.drawRadialGradient(gradient,startCenter:CGPoint(x:1480+sin(t*0.3)*100,y:580),startRadius:20,endCenter:CGPoint(x:1480,y:580),endRadius:900,options:[])
 c.setStrokeColor(color(0.35,0.65,0.98,0.08));c.setLineWidth(1)
 for x in stride(from:0,through:W,by:80){c.move(to:CGPoint(x:x,y:0));c.addLine(to:CGPoint(x:x,y:H))};for y in stride(from:0,through:H,by:80){c.move(to:CGPoint(x:0,y:y));c.addLine(to:CGPoint(x:W,y:y))};c.strokePath()
 if let mark=logoCG {c.draw(mark,in:CGRect(x:96,y:923,width:68,height:68))}
 text(c,"imkon",180,935,48,white,true);text(c,"ai.",328,935,48,lime)
 text(c,"MULOQOTDA TENG IMKONIYATLAR",103,885,16,muted)
 let appear=min(1,local/0.75),fade=min(1,(6-local)/0.5),alpha=CGFloat(appear*fade),lift=CGFloat((1-appear)*24)
 c.saveGState();c.setAlpha(alpha)
 if phase==0 {
  text(c,"Har bir insonning",100,620-lift,95,white)
  text(c,"aytadigan gapi bor.",100,495-lift,95,lime,true)
  text(c,"Tushunish — yaqinlikning boshlanishi.",105,395-lift,30,muted)
 } else if phase==1 {
  text(c,"Gaplar",100,625-lift,105,white)
  text(c,"ko‘rinsin.",100,495-lift,105,lime,true)
  text(c,"Ovozdan matnga.",105,395-lift,32,muted)
  rounded(c,1060,405,710,215,26,color(1,1,1))
  text(c,"JONLI SUBTITR · NAMUNA",1100,562,17,color(0.39,0.57,0.78),true)
  text(c,"Assalomu alaykum!",1100,490,46,color(0.20,0.40,0.68))
  text(c,"Sizga yordam bera olamanmi?",1100,440,32,color(0.39,0.57,0.78))
 } else if phase==2 {
  text(c,"Fikringiz",100,625-lift,105,white)
  text(c,"eshitilsin.",100,495-lift,105,lime,true)
  text(c,"Matndan ovozga.",105,395-lift,32,muted)
  rounded(c,1060,470,710,130,26,color(0.87,0.94,1))
  text(c,"Menga yordam kerak.",1100,517,47,white)
 } else {
  text(c,"Bir-birimizni",100,625-lift,100,white)
  text(c,"tushunaylik.",100,495-lift,100,lime,true)
  rounded(c,105,360,450,66,12,lime)
  text(c,"imkon · Muloqotni boshlang",137,383,25,color(1,1,1),true)
 }
 if phase == 3, let mascotImage=mascotCG {c.draw(mascotImage,in:CGRect(x:1170,y:210,width:580,height:580))}
 if phase == 0 {
  c.saveGState();c.translateBy(x:1430,y:580);c.rotate(by:CGFloat(t*0.13));c.scaleBy(x:0.72,y:1)
  c.setStrokeColor(color(0.49,0.73,1,0.25));c.setLineWidth(94);c.strokeEllipse(in:CGRect(x:-265,y:-265,width:530,height:530))
  c.setStrokeColor(color(0.36,0.65,1,0.5));c.setLineWidth(2);c.strokeEllipse(in:CGRect(x:-308,y:-308,width:616,height:616));c.restoreGState()
 }
 if phase==1 || phase==2 {for j in 0..<35 {let h=CGFloat(25+abs(sin(Double(j)*0.7+t*3))*78);rounded(c,1090+CGFloat(j)*18,310-h/2,5,h,2,lime)}}
 c.restoreGState()
 rounded(c,100,80,1720,85,15,color(1,1,1,0.85))
 text(c,subtitle[phase],145,111,29,white)
 text(c,"ZUILD TEAM · NAMANGAN",101,32,13,muted)
 rounded(c,100,16,1720*CGFloat(t/24),3,1,lime)
 if i==60,let image=c.makeImage(){let rep=NSBitmapImageRep(cgImage:image);try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:URL(fileURLWithPath:dest).deletingLastPathComponent().appendingPathComponent("video-poster.png").path))}
 CVPixelBufferUnlockBaseAddress(b,[])
 if !adapter.append(b,withPresentationTime:CMTime(value:Int64(i),timescale:fps)){fatalError("Append: \(String(describing:writer.error))")}
}
input.markAsFinished();let sem=DispatchSemaphore(value:0);writer.finishWriting{sem.signal()};sem.wait()
print("Video status: \(writer.status.rawValue), \(String(describing:writer.error))")
