// fcimg — piccolo convertitore di immagini per Provinia (usa ImageIO di macOS).
//
//   fcimg tojpeg <sorgente> <destinazione> [qualità 0-1]
//       Converte in JPEG alle dimensioni originali (PNG, TIFF, BMP, WebP… -> JPEG).
//
//   fcimg export <sorgente> <destinazione> [--quality 0-1] [--rotate 0|90|180|270]
//                [--max N | --width N | --height N] [--nogps]
//       Legge qualsiasi formato supportato da macOS (anche RAW, DNG, PSD, HEIC),
//       applica l'orientamento della fotocamera e la rotazione (in senso orario),
//       ridimensiona senza mai ingrandire (--max = bordo lungo) e scrive un JPEG.
//
//   fcimg serve
//       Resta aperto e sviluppa i RAW con Core Image (CIRAWFilter): legge una richiesta
//       JSON per riga da stdin, {"src", "dst", "max", "rot", "q", "v": {regolazioni}},
//       scrive un JPEG e risponde "ok" (o "errore: …") su stdout. Il RAW dell'ultima
//       richiesta resta in memoria (letto per intero: il file non resta aperto) e
//       muovendo un cursore non si rilegge dal NAS.
//       Le regolazioni hanno i nomi di Camera Raw (Exposure2012, Contrast2012…) ma gli
//       algoritmi sono di Apple: la resa somiglia, non è identica.
//
//   fcimg apps <file>
//       Stampa in JSON le app che possono aprire il file (come «Apri con» del Finder):
//       [{"name", "path", "default"}], la predefinita per prima.
//
//   fcimg info <file>
//       Stampa in JSON i dati di scatto (fotocamera, obiettivo, focale, tempo,
//       apertura, ISO) e la posizione GPS (lat, lon), leggendo solo i metadati,
//       senza decodificare l'immagine.
//
// In tojpeg ed export le parti trasparenti vanno su fondo bianco (un JPEG non può
// essere trasparente) e si mantengono profilo colore e dati EXIF/GPS/IPTC.
// Si compila con mac/crea_app.sh.

import Foundation
import ImageIO
import CoreGraphics
import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments

// ---- sviluppo dei RAW (fcimg serve) ----

struct DevError: Error { let message: String }

final class Developer {
    let context = CIContext(options: [.cacheIntermediates: true])
    var path = ""
    var raw: CIRAWFilter? = nil
    var asShot: (Float, Float) = (5000, 0)

    func render(_ req: [String: Any]) throws {
        guard let src = req["src"] as? String, let dst = req["dst"] as? String else {
            throw DevError(message: "richiesta incompleta")
        }
        let v = req["v"] as? [String: Any] ?? [:]
        func num(_ k: String) -> Double { (v[k] as? NSNumber)?.doubleValue ?? 0 }
        let maxEdge = (req["max"] as? NSNumber)?.doubleValue ?? 0
        let rot = (((req["rot"] as? NSNumber)?.intValue ?? 0) % 360 + 360) % 360
        let quality = (req["q"] as? NSNumber)?.doubleValue ?? 0.88

        if src != path || raw == nil {
            raw = nil
            // il file si legge tutto e si chiude subito: un RAW tenuto aperto sul NAS (SMB)
            // impedisce ad altri programmi di aprirlo (Photoshop: «errore di disco»)
            guard let data = try? Data(contentsOf: URL(fileURLWithPath: src)) else {
                throw DevError(message: "file non leggibile")
            }
            let hint = src.lowercased().hasSuffix(".dng") ? "com.adobe.raw-image" : nil
            guard let f = CIRAWFilter(imageData: data, identifierHint: hint) else {
                throw DevError(message: "RAW non leggibile")
            }
            raw = f
            path = src
            asShot = (f.neutralTemperature, f.neutralTint)
        }
        let f = raw!

        // nel RAW: esposizione e bilanciamento del bianco (temperatura e tinta di Camera Raw)
        f.exposure = Float(num("Exposure2012"))
        if let t = v["Temperature"] as? NSNumber {
            f.neutralTemperature = t.floatValue
            f.neutralTint = Float(num("Tint"))
        } else {
            f.neutralTemperature = asShot.0
            f.neutralTint = asShot.1
        }
        let native = f.nativeSize
        let longest = Double(max(native.width, native.height))
        f.scaleFactor = maxEdge > 0 && longest > 0 ? Float(min(1, maxEdge / longest)) : 1
        guard var img = f.outputImage else { throw DevError(message: "sviluppo non riuscito") }
        let extent = img.extent
        let size = Double(max(extent.width, extent.height))

        let dehaze = num("Dehaze") / 100

        // luci (in negativo) e ombre: regolazione locale, come in Camera Raw
        let H = num("Highlights2012") / 100, S = num("Shadows2012") / 100
        if H < 0 || S != 0 {
            let hs = CIFilter.highlightShadowAdjust()
            hs.inputImage = img.clampedToExtent()
            hs.radius = Float(size * 0.01)
            hs.shadowAmount = Float(S * 0.7)
            hs.highlightAmount = Float(H < 0 ? 1 + H * 0.75 : 1)
            img = (hs.outputImage ?? img).cropped(to: extent)
        }

        // foschia in negativo: un velo chiaro e freddo sopra la foto, come in Camera Raw
        if dehaze < 0 {
            let a = CGFloat(-dehaze * 0.62)
            let m = CIFilter.colorMatrix()
            m.inputImage = img
            m.rVector = CIVector(x: 1 - a, y: 0, z: 0, w: 0)
            m.gVector = CIVector(x: 0, y: 1 - a, z: 0, w: 0)
            m.bVector = CIVector(x: 0, y: 0, z: 1 - a, w: 0)
            m.aVector = CIVector(x: 0, y: 0, z: 0, w: 1)
            m.biasVector = CIVector(x: a * 0.30, y: a * 0.33, z: a * 0.55, w: 0)   // grigio-azzurro (luce lineare)
            img = m.outputImage ?? img
        }

        // curva dei toni: contrasto, luci in positivo, bianchi, neri (e la foschia)
        let C = num("Contrast2012") / 100 + max(0, dehaze) * 0.15
        let W = num("Whites2012") / 100 + max(0, dehaze) * 0.15, B = num("Blacks2012") / 100 - max(0, dehaze) * 0.08
        let Hp = max(0, H)
        if C != 0 || W != 0 || B != 0 || Hp != 0 {
            let n = 256
            var data = [Float32]()
            data.reserveCapacity(n * 3)
            var last: Double = 0
            for i in 0..<n {
                let x = Double(i) / Double(n - 1)
                var y = x
                y += C * 0.11 * sin(2 * Double.pi * (x - 0.5)) * (C > 0 ? 1 : 0.8)
                y += Hp * 0.14 * exp(-pow((x - 0.8) / 0.18, 2))
                // bianchi: in positivo sposta il punto di bianco (con una spalla morbida)
                if W > 0 {
                    let t = y * (1 + 1.1 * W)
                    y = t <= 0.8 ? t : 0.8 + 0.2 * (1 - exp(-(t - 0.8) / 0.2))
                } else if W < 0 {
                    y -= -W * 0.3 * pow(y, 3)
                }
                // neri: scuriscono (o schiariscono) soprattutto le ombre, sfumando verso le luci
                y = min(1, max(0, y))
                if B < 0 {
                    y = pow(y, 1 + 1.5 * -B * (1 - y))
                } else if B > 0 {
                    y = 1 - pow(1 - y, 1 + 1.3 * B * y)
                }
                y = max(last, min(1, max(0, y)))          // sempre crescente
                last = y
                let c = Float32(y)
                data.append(c); data.append(c); data.append(c)
            }
            if let curves = CIFilter(name: "CIColorCurves") {
                curves.setValue(img, forKey: kCIInputImageKey)
                curves.setValue(data.withUnsafeBufferPointer { Data(buffer: $0) }, forKey: "inputCurvesData")
                curves.setValue(CIVector(x: 0, y: 1), forKey: "inputCurvesDomain")
                curves.setValue(CGColorSpace(name: CGColorSpace.sRGB)!, forKey: "inputColorSpace")
                img = curves.outputImage ?? img
            }
        }

        // texture (dettagli fini) e chiarezza (contrasto locale): maschera di contrasto
        func unsharp(_ amount: Double, radius: Double) {
            guard amount != 0 else { return }
            let u = CIFilter.unsharpMask()
            u.inputImage = img.clampedToExtent()
            u.radius = Float(radius)
            u.intensity = Float(amount)
            img = (u.outputImage ?? img).cropped(to: extent)
        }
        // in negativo una maschera con intensità −1 è una sfocatura: texture ammorbidisce i
        // dettagli medi, chiarezza dà la resa morbida e un po' luminosa di Camera Raw
        let T = num("Texture") / 100, Cl = num("Clarity2012") / 100
        unsharp(T < 0 ? T * 1.0 : T * 0.9, radius: T < 0 ? max(2, size / 300) : max(1.5, size / 650))
        if Cl < 0 {
            unsharp(Cl * 0.75, radius: size * 0.02)
        } else {
            unsharp(Cl * 0.3 + max(0, dehaze) * 0.15, radius: size * 0.008)
        }

        // vividezza, saturazione, bianco e nero
        let vib = num("Vibrance") / 100
        if vib != 0 {
            let vf = CIFilter.vibrance()
            vf.inputImage = img
            vf.amount = Float(vib * (vib > 0 ? 1.6 : 1))
            img = vf.outputImage ?? img
        }
        let gray = (v["ConvertToGrayscale"] as? Bool) ?? ((v["ConvertToGrayscale"] as? NSNumber)?.boolValue ?? false)
        let sat = gray ? 0 : max(0, 1 + num("Saturation") / 100 + max(0, vib) * 0.3 + dehaze * 0.4)
        if sat != 1 {
            let cc = CIFilter.colorControls()
            cc.inputImage = img
            cc.saturation = Float(sat)
            img = cc.outputImage ?? img
        }

        // rotazione decisa nel catalogo (in senso orario)
        switch rot {
        case 90: img = img.oriented(.right)
        case 180: img = img.oriented(.down)
        case 270: img = img.oriented(.left)
        default: break
        }
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))

        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let opts = [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality]
        try context.writeJPEGRepresentation(of: img, to: URL(fileURLWithPath: dst), colorSpace: space, options: opts)
    }
}

if args.count == 2 && args[1] == "serve" {
    let dev = Developer()
    while let line = readLine() {
        var answer = "ok"
        if let data = line.data(using: .utf8),
           let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            do { try autoreleasepool { try dev.render(req) } }
            catch let e as DevError { answer = "errore: " + e.message }
            catch { answer = "errore: " + error.localizedDescription }
        } else {
            answer = "errore: richiesta non valida"
        }
        FileHandle.standardOutput.write((answer + "\n").data(using: .utf8)!)
    }
    exit(0)
}

if args.count == 3 && args[1] == "apps" {
    let url = URL(fileURLWithPath: args[2])
    let ws = NSWorkspace.shared
    let def = ws.urlForApplication(toOpen: url)?.standardizedFileURL
    var seen = Set<String>()
    var out: [[String: Any]] = []
    for app in ws.urlsForApplications(toOpen: url) {
        let path = app.standardizedFileURL.path
        let info = Bundle(url: app)?.infoDictionary ?? [:]
        let name = (info["CFBundleDisplayName"] as? String) ?? (info["CFBundleName"] as? String)
            ?? app.deletingPathExtension().lastPathComponent
        if seen.contains(path) { continue }
        seen.insert(path)
        out.append(["name": name, "path": path, "default": app.standardizedFileURL == def])
    }
    out.sort { a, b in
        let da = a["default"] as? Bool ?? false, db = b["default"] as? Bool ?? false
        if da != db { return da }
        return (a["name"] as? String ?? "").localizedCaseInsensitiveCompare(b["name"] as? String ?? "") == .orderedAscending
    }
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out))
    exit(0)
}

if args.count == 3 && args[1] == "info" {
    let url = URL(fileURLWithPath: args[2])
    let opts = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let src = CGImageSourceCreateWithURL(url as CFURL, opts),
          let props = CGImageSourceCopyPropertiesAtIndex(src, 0, opts) as? [String: Any] else {
        fail("metadati non leggibili")
    }
    let tiff = props[kCGImagePropertyTIFFDictionary as String] as? [String: Any] ?? [:]
    let exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
    let aux = props[kCGImagePropertyExifAuxDictionary as String] as? [String: Any] ?? [:]
    var out: [String: Any] = [:]
    out["make"] = tiff[kCGImagePropertyTIFFMake as String]
    out["model"] = tiff[kCGImagePropertyTIFFModel as String]
    out["lens"] = exif[kCGImagePropertyExifLensModel as String] ?? aux[kCGImagePropertyExifAuxLensModel as String]
    out["lens_make"] = exif[kCGImagePropertyExifLensMake as String]
    out["focal"] = exif[kCGImagePropertyExifFocalLength as String]
    out["focal35"] = exif[kCGImagePropertyExifFocalLenIn35mmFilm as String]
    out["exposure"] = exif[kCGImagePropertyExifExposureTime as String]
    out["fnumber"] = exif[kCGImagePropertyExifFNumber as String]
    if let iso = exif[kCGImagePropertyExifISOSpeedRatings as String] as? [Any], let first = iso.first {
        out["iso"] = first
    }
    if let gps = props[kCGImagePropertyGPSDictionary as String] as? [String: Any],
       var lat = (gps[kCGImagePropertyGPSLatitude as String] as? NSNumber)?.doubleValue,
       var lon = (gps[kCGImagePropertyGPSLongitude as String] as? NSNumber)?.doubleValue {
        if (gps[kCGImagePropertyGPSLatitudeRef as String] as? String)?.uppercased() == "S" { lat = -lat }
        if (gps[kCGImagePropertyGPSLongitudeRef as String] as? String)?.uppercased() == "W" { lon = -lon }
        if (lat != 0 || lon != 0) && abs(lat) <= 90 && abs(lon) <= 180 {
            out["lat"] = lat
            out["lon"] = lon
        }
    }
    let clean = out.filter { JSONSerialization.isValidJSONObject([$0.value]) }
    let data = try! JSONSerialization.data(withJSONObject: clean)
    FileHandle.standardOutput.write(data)
    exit(0)
}

guard args.count >= 4, args[1] == "tojpeg" || args[1] == "export" else {
    fail("uso: fcimg tojpeg <sorgente> <destinazione> [qualità] | fcimg export <sorgente> <destinazione> [opzioni]")
}
let mode = args[1]
let srcURL = URL(fileURLWithPath: args[2])
let dstURL = URL(fileURLWithPath: args[3])

var quality = 0.92
var rotation = 0
var maxEdge: Double? = nil
var fixedWidth: Double? = nil
var fixedHeight: Double? = nil
var noGPS = false
if mode == "tojpeg" {
    if args.count > 4 { quality = Double(args[4]) ?? 0.92 }
} else {
    var i = 4
    func value() -> String {
        i += 1
        guard i < args.count else { fail("valore mancante per \(args[i - 1])") }
        return args[i]
    }
    while i < args.count {
        switch args[i] {
        case "--quality": quality = Double(value()) ?? 0.92
        case "--rotate": rotation = ((Int(value()) ?? 0) % 360 + 360) % 360
        case "--max": maxEdge = Double(value())
        case "--width": fixedWidth = Double(value())
        case "--height": fixedHeight = Double(value())
        case "--nogps": noGPS = true
        default: fail("opzione sconosciuta: \(args[i])")
        }
        i += 1
    }
}

guard let source = CGImageSourceCreateWithURL(srcURL as CFURL, nil) else { fail("immagine non leggibile") }
let props = (CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]) ?? [:]

var image: CGImage
if mode == "tojpeg" {
    guard let img = CGImageSourceCreateImageAtIndex(source, 0, nil) else { fail("immagine non leggibile") }
    image = img
} else {
    // dimensioni già orientate e poi ruotate: servono per calcolare la scala
    let pw = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue ?? 0
    let ph = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue ?? 0
    let orientation = (props[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
    let swapped = [5, 6, 7, 8].contains(orientation)
    let ow = swapped ? ph : pw, oh = swapped ? pw : ph
    let fw = (rotation == 90 || rotation == 270) ? oh : ow
    let fh = (rotation == 90 || rotation == 270) ? ow : oh
    var scale = 1.0
    if fw > 0 && fh > 0 {
        if let m = maxEdge { scale = min(scale, m / max(fw, fh)) }
        if let w = fixedWidth { scale = min(scale, w / fw) }
        if let h = fixedHeight { scale = min(scale, h / fh) }
    }
    let longest = max(ow, oh)
    let maxPixels = longest > 0 ? max(1, Int((longest * scale).rounded())) : 100_000
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,   // dall'immagine vera, non dall'anteprima
        kCGImageSourceCreateThumbnailWithTransform: true,     // applica l'orientamento della fotocamera
        kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let img = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
        fail("immagine non leggibile")
    }
    image = img
}

// disegno su fondo bianco, con la rotazione richiesta
let iw = image.width, ih = image.height
let turned = rotation == 90 || rotation == 270
let cw = turned ? ih : iw, ch = turned ? iw : ih
var space = CGColorSpace(name: CGColorSpace.sRGB)!
if let own = image.colorSpace, own.model == .rgb { space = own }   // es. Display P3, Adobe RGB
guard let ctx = CGContext(data: nil, width: cw, height: ch, bitsPerComponent: 8, bytesPerRow: 0,
                          space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
    fail("memoria insufficiente")
}
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
ctx.fill(CGRect(x: 0, y: 0, width: cw, height: ch))
ctx.interpolationQuality = .high
switch rotation {
case 90:  ctx.translateBy(x: 0, y: CGFloat(ch)); ctx.rotate(by: -.pi / 2)
case 180: ctx.translateBy(x: CGFloat(cw), y: CGFloat(ch)); ctx.rotate(by: .pi)
case 270: ctx.translateBy(x: CGFloat(cw), y: 0); ctx.rotate(by: .pi / 2)
default: break
}
ctx.draw(image, in: CGRect(x: 0, y: 0, width: iw, height: ih))
guard let flat = ctx.makeImage() else { fail("conversione non riuscita") }

guard let dest = CGImageDestinationCreateWithURL(dstURL as CFURL, "public.jpeg" as CFString, 1, nil) else {
    fail("impossibile scrivere il file")
}
var out: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
var keys = [kCGImagePropertyExifDictionary, kCGImagePropertyIPTCDictionary, kCGImagePropertyTIFFDictionary]
if !noGPS { keys.append(kCGImagePropertyGPSDictionary) }
for key in keys {
    if let value = props[key] { out[key] = value }
}
if mode == "tojpeg" {
    if let o = props[kCGImagePropertyOrientation] { out[kCGImagePropertyOrientation] = o }
} else {
    // i pixel sono già orientati: l'orientamento nel file deve essere "normale"
    out[kCGImagePropertyOrientation] = 1
    if var tiff = out[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
        tiff[kCGImagePropertyTIFFOrientation] = 1
        out[kCGImagePropertyTIFFDictionary] = tiff
    }
}
CGImageDestinationAddImage(dest, flat, out as CFDictionary)
guard CGImageDestinationFinalize(dest) else { fail("scrittura non riuscita") }
