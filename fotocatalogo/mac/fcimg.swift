// fcimg — piccolo convertitore di immagini per Provinia (usa ImageIO di macOS).
//
//   fcimg tojpeg <sorgente> <destinazione> [qualità 0-1]
//       Converte in JPEG alle dimensioni originali (PNG, TIFF, BMP, WebP… -> JPEG).
//
//   fcimg export <sorgente> <destinazione> [--quality 0-1] [--rotate 0|90|180|270]
//                [--max N | --width N | --height N] [--nogps]
//                [--watermark <immagine> --wm-corner tl|tr|bl|br --wm-size 0-1 --wm-opacity 0-1
//                 --wm-margin 0-1]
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
//       Con {"cmd": "stats", "src"} risponde "ok {json}" con l'istogramma di uno sviluppo
//       neutro (per lo sviluppo automatico); con {"cmd": "awb", "src"} il bilanciamento del bianco
//       automatico ("asShot" e "auto": temperatura e tinta in scala Core Image); con "meta": true il JPEG porta i dati EXIF/GPS/IPTC
//       dell'originale ("nogps" li toglie), con "width"/"height" ha larghezza o altezza fissa,
//       con "wm": {"path", "corner", "size", "opacity", "margin"} porta un watermark.
//
//   fcimg stats <file>…
//       Le stesse misure in JSON (con "awb" il bilanciamento automatico), per tarare lo
//       sviluppo automatico (strumenti/taratura_auto.py).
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
// Watermark (solo esportazione): un'immagine, di solito un PNG trasparente, in un angolo.
// Il suo lato più lungo è "size" volte il lato corto della foto, a "margin" volte il lato
// corto dal bordo, con l'opacità "opacity": così ha lo stesso peso a qualunque dimensione.
// Si compila con mac/crea_app.sh.

import Foundation
import ImageIO
import CoreGraphics
import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins

struct WatermarkError: Error { let message: String }

struct Watermark {
    let image: CGImage
    let corner: String      // "tl", "tr", "bl", "br" (in alto/in basso, a sinistra/a destra)
    let size: Double
    let opacity: Double
    let margin: Double

    // l'immagine resta in memoria finché il file non cambia: un'esportazione la usa per ogni foto
    static var cache: (key: String, image: CGImage)? = nil

    init(path: String, corner: String, size: Double, opacity: Double, margin: Double) throws {
        let attrs = try? FileManager.default.attributesOfItem(atPath: path)
        let key = path + "|" + String(describing: attrs?[.modificationDate] ?? "") + "|"
                  + String(describing: attrs?[.size] ?? "")
        if let c = Watermark.cache, c.key == key {
            image = c.image
        } else {
            let opts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 8000,
            ]
            guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
                  let img = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else {
                throw WatermarkError(message: "immagine del watermark non leggibile")
            }
            image = img
            Watermark.cache = (key, img)
        }
        self.corner = ["tl", "tr", "bl", "br"].contains(corner) ? corner : "br"
        self.size = min(1, max(0.01, size))
        self.opacity = min(1, max(0, opacity))
        self.margin = min(0.3, max(0, margin))
    }

    init(json: [String: Any]) throws {
        func num(_ k: String, _ d: Double) -> Double { (json[k] as? NSNumber)?.doubleValue ?? d }
        guard let path = json["path"] as? String else { throw WatermarkError(message: "watermark senza file") }
        try self.init(path: path, corner: json["corner"] as? String ?? "br", size: num("size", 0.2),
                      opacity: num("opacity", 0.7), margin: num("margin", 0.03))
    }

    // disegna nel contesto (origine in basso a sinistra, senza trasformazioni in sospeso)
    func draw(in ctx: CGContext, width: Int, height: Int) {
        let short = Double(min(width, height))
        let m = (short * margin).rounded()
        let iw = Double(image.width), ih = Double(image.height)
        guard iw > 0, ih > 0 else { return }
        // il lato più lungo del watermark vale size × il lato corto della foto, senza uscire dalla foto
        var k = short * size / max(iw, ih)
        k = min(k, (Double(width) - 2 * m) / iw, (Double(height) - 2 * m) / ih)
        guard k > 0 else { return }
        let w = iw * k, h = ih * k
        let x = corner.hasSuffix("l") ? m : Double(width) - m - w
        let y = corner.hasPrefix("b") ? m : Double(height) - m - h
        ctx.saveGState()
        ctx.setAlpha(CGFloat(opacity))
        ctx.interpolationQuality = .high
        ctx.draw(image, in: CGRect(x: x, y: y, width: w, height: h))
        ctx.restoreGState()
    }

    // una copia di `img` con il watermark
    func applied(to img: CGImage) throws -> CGImage {
        var space = CGColorSpace(name: CGColorSpace.sRGB)!
        if let own = img.colorSpace, own.model == .rgb { space = own }
        guard let ctx = CGContext(data: nil, width: img.width, height: img.height, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            throw WatermarkError(message: "memoria insufficiente")
        }
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: img.width, height: img.height))
        draw(in: ctx, width: img.width, height: img.height)
        guard let out = ctx.makeImage() else { throw WatermarkError(message: "watermark non riuscito") }
        return out
    }
}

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
    var data = Data()
    var asShot: (Float, Float) = (5000, 0)

    // il file si legge tutto e si chiude subito: un RAW tenuto aperto sul NAS (SMB)
    // impedisce ad altri programmi di aprirlo (Photoshop: «errore di disco»)
    func load(_ src: String) throws -> CIRAWFilter {
        if src == path, let f = raw { return f }
        raw = nil
        guard let d = try? Data(contentsOf: URL(fileURLWithPath: src)) else {
            throw DevError(message: "file non leggibile")
        }
        let hint = src.lowercased().hasSuffix(".dng") ? "com.adobe.raw-image" : nil
        guard let f = CIRAWFilter(imageData: d, identifierHint: hint) else {
            throw DevError(message: "RAW non leggibile")
        }
        raw = f
        data = d
        path = src
        asShot = (f.neutralTemperature, f.neutralTint)
        return f
    }

    // Misure per lo sviluppo automatico: istogramma della luminanza (256 valori, sRGB) e
    // saturazione media di uno sviluppo neutro piccolo («Come scattato», cursori a zero)
    func stats(_ src: String) throws -> [String: Any] {
        let f = try load(src)
        f.exposure = 0
        f.neutralTemperature = asShot.0
        f.neutralTint = asShot.1
        let native = f.nativeSize
        let longest = Double(max(native.width, native.height))
        f.scaleFactor = longest > 0 ? Float(min(1, 640 / longest)) : 1
        guard let img = f.outputImage else { throw DevError(message: "sviluppo non riuscito") }
        let w = Int(img.extent.width), h = Int(img.extent.height)
        guard w > 0, h > 0 else { throw DevError(message: "immagine vuota") }
        var buf = [UInt8](repeating: 0, count: w * h * 4)
        context.render(img, toBitmap: &buf, rowBytes: w * 4, bounds: img.extent, format: .RGBA8,
                       colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
        var hist = [Int](repeating: 0, count: 256)
        var sat = 0.0
        var i = 0
        while i < buf.count {
            let r = Double(buf[i]), g = Double(buf[i + 1]), b = Double(buf[i + 2])
            let y = 0.2126 * r + 0.7152 * g + 0.0722 * b
            hist[min(255, Int(y.rounded()))] += 1
            let mx = max(r, g, b), mn = min(r, g, b)
            if mx > 0 { sat += (mx - mn) / mx }
            i += 4
        }
        return ["hist": hist, "sat": sat / Double(w * h), "w": w, "h": h]
    }

    // Bilanciamento del bianco automatico: colore medio (RGB lineare) di uno sviluppo piccolo,
    // saltando i pixel bruciati o troppo scuri. Tarato sull'Auto di Lightroom: la media semplice
    // («mondo grigio») gli somiglia molto più che pesare i pixel quasi neutri
    func awbMeasure(_ f: CIRAWFilter, _ temp: Float, _ tint: Float) throws -> (Double, Double, Double) {
        f.neutralTemperature = temp
        f.neutralTint = tint
        guard let img = f.outputImage else { throw DevError(message: "sviluppo non riuscito") }
        let w = Int(img.extent.width), h = Int(img.extent.height)
        guard w > 0, h > 0 else { throw DevError(message: "immagine vuota") }
        var buf = [Float](repeating: 0, count: w * h * 4)
        context.render(img, toBitmap: &buf, rowBytes: w * 16, bounds: img.extent, format: .RGBAf,
                       colorSpace: CGColorSpace(name: CGColorSpace.linearSRGB)!)
        // per la taratura (strumenti/taratura_auto.py): FCIMG_AWB_SIGMA quanto contano i pixel
        // colorati (grande = media di tutta la foto), FCIMG_AWB_POW quanto contano quelli chiari
        let env = ProcessInfo.processInfo.environment
        let sigma = Double(env["FCIMG_AWB_SIGMA"] ?? "") ?? 1000
        let bright = Double(env["FCIMG_AWB_POW"] ?? "") ?? 0
        var sr = 0.0, sg = 0.0, sb = 0.0, sw = 0.0
        var i = 0
        while i < buf.count {
            let r = Double(buf[i]), g = Double(buf[i + 1]), b = Double(buf[i + 2])
            i += 4
            let mx = max(r, g, b), mn = min(r, g, b)
            if mx > 0.92 || mx < 0.004 { continue }
            let chroma = (mx - mn) / mx
            let wgt = exp(-pow(chroma / sigma, 2)) * pow(mx, bright)
            sr += r * wgt; sg += g * wgt; sb += b * wgt; sw += wgt
        }
        guard sw > 0 else { throw DevError(message: "foto troppo scura o bruciata") }
        return (sr / sw, sg / sw, sb / sw)
    }

    // Temperatura e tinta (scala di Core Image, uguale a Camera Raw) che rendono neutra la media:
    // qualche passo di Newton su (mired, tinta) con lo jacobiano stimato sviluppando
    func awb(_ src: String) throws -> [String: Any] {
        let f = try load(src)
        f.exposure = 0
        let native = f.nativeSize
        let longest = Double(max(native.width, native.height))
        f.scaleFactor = longest > 0 ? Float(min(1, 240 / longest)) : 1
        func err(_ m: Double, _ t: Double) throws -> (Double, Double) {
            let (r, g, b) = try awbMeasure(f, Float(1e6 / m), Float(t))
            let lr = log(max(r, 1e-6)), lg = log(max(g, 1e-6)), lb = log(max(b, 1e-6))
            return (lb - lr, lg - (lr + lb) / 2)        // blu-ambra, verde-magenta
        }
        var m = 1e6 / Double(max(asShot.0, 1000)), t = Double(asShot.1)
        for _ in 0..<5 {
            let e = try err(m, t)
            if abs(e.0) < 0.01 && abs(e.1) < 0.01 { break }
            let em = try err(m + 10, t), et = try err(m, t + 5)
            let a = (em.0 - e.0) / 10, c = (em.1 - e.1) / 10     // derivate rispetto ai mired
            let b = (et.0 - e.0) / 5, d = (et.1 - e.1) / 5        // e alla tinta
            let det = a * d - b * c
            if abs(det) < 1e-9 { break }
            var dm = -(d * e.0 - b * e.1) / det, dt = -(-c * e.0 + a * e.1) / det
            dm = max(-120, min(120, dm)); dt = max(-40, min(40, dt))
            m = max(100, min(500, m + dm)); t = max(-150, min(150, t + dt))   // 2000–10000 K
        }
        f.neutralTemperature = asShot.0
        f.neutralTint = asShot.1
        return ["asShot": [Double(asShot.0), Double(asShot.1)], "auto": [1e6 / m, t]]
    }

    func render(_ req: [String: Any]) throws {
        guard let src = req["src"] as? String, let dst = req["dst"] as? String else {
            throw DevError(message: "richiesta incompleta")
        }
        let v = req["v"] as? [String: Any] ?? [:]
        func num(_ k: String) -> Double { (v[k] as? NSNumber)?.doubleValue ?? 0 }
        let maxEdge = (req["max"] as? NSNumber)?.doubleValue ?? 0
        let fixedW = (req["width"] as? NSNumber)?.doubleValue ?? 0      // esportazione: larghezza
        let fixedH = (req["height"] as? NSNumber)?.doubleValue ?? 0     // o altezza fissa
        let rot = (((req["rot"] as? NSNumber)?.intValue ?? 0) % 360 + 360) % 360
        let quality = (req["q"] as? NSNumber)?.doubleValue ?? 0.88
        let meta = (req["meta"] as? Bool) ?? false                       // copia EXIF/GPS/IPTC
        let noGPS = (req["nogps"] as? Bool) ?? false

        let f = try load(src)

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
        var scale = maxEdge > 0 && longest > 0 ? min(1, maxEdge / longest) : 1
        if fixedW > 0 || fixedH > 0 {
            // dimensioni a scala 1 già orientate, poi ruotate come nel catalogo
            f.scaleFactor = 1
            if let full = f.outputImage?.extent, full.width > 0, full.height > 0 {
                let turned = rot == 90 || rot == 270
                let fw = Double(turned ? full.height : full.width), fh = Double(turned ? full.width : full.height)
                if fixedW > 0 { scale = min(scale, fixedW / fw) }
                if fixedH > 0 { scale = min(scale, fixedH / fh) }
            }
        }
        f.scaleFactor = Float(scale)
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
        // Luci in negativo e Ombre in positivo di Camera Raw agiscono molto più della regolazione
        // locale di Core Image: una curva globale in più, tarata su 5 coppie di JPEG sviluppati da
        // Provinia e da Photoshop con gli stessi valori (dicembre 2026, scarto medio da 18 a 7 livelli
        // su 255): le ombre più profonde si aprono, le luci (bianco compreso) si abbassano
        let Sp = max(0, S), Hn = max(0, -H)
        if C != 0 || W != 0 || B != 0 || Hp != 0 || Sp != 0 || Hn != 0 {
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
                y = min(1, max(0, y))
                if Sp > 0 { y += 2.59 * Sp * y * pow(1 - y, 8.44) }
                if Hn > 0 { y -= 0.226 * Hn * pow(y, 0.847) }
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

        var watermark: Watermark? = nil
        if let w = req["wm"] as? [String: Any] {
            do { watermark = try Watermark(json: w) } catch let e as WatermarkError { throw DevError(message: e.message) }
        }

        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        if !meta && watermark == nil {
            let opts = [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality]
            try context.writeJPEGRepresentation(of: img, to: URL(fileURLWithPath: dst), colorSpace: space, options: opts)
            return
        }
        // esportazione: JPEG con i dati EXIF/GPS/IPTC dell'originale, orientamento «normale»
        guard var cg = context.createCGImage(img, from: img.extent, format: .RGBA8, colorSpace: space),
              let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: dst) as CFURL, "public.jpeg" as CFString, 1, nil) else {
            throw DevError(message: "scrittura non riuscita")
        }
        if let wm = watermark {
            do { cg = try wm.applied(to: cg) } catch let e as WatermarkError { throw DevError(message: e.message) }
        }
        var props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        if meta, let source = CGImageSourceCreateWithData(data as CFData, nil),
           let p = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] {
            var keys = [kCGImagePropertyExifDictionary, kCGImagePropertyIPTCDictionary, kCGImagePropertyTIFFDictionary]
            if !noGPS { keys.append(kCGImagePropertyGPSDictionary) }
            for k in keys { if let x = p[k] { props[k] = x } }
        }
        props[kCGImagePropertyOrientation] = 1
        if var tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
            tiff[kCGImagePropertyTIFFOrientation] = 1
            props[kCGImagePropertyTIFFDictionary] = tiff
        }
        CGImageDestinationAddImage(dest, cg, props as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { throw DevError(message: "scrittura non riuscita") }
    }
}

if args.count >= 3 && args[1] == "stats" {           // per la taratura dello sviluppo automatico
    let dev = Developer()
    var all: [String: Any] = [:]
    for p in args.dropFirst(2) {
        do {
            var st = try dev.stats(p)
            st["awb"] = try dev.awb(p)
            all[p] = st
        } catch { all[p] = ["errore": "\(error)"] }
    }
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: all))
    exit(0)
}

if args.count == 2 && args[1] == "serve" {
    let dev = Developer()
    while let line = readLine() {
        var answer = "ok"
        if let data = line.data(using: .utf8),
           let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            do {
                try autoreleasepool {
                    if (req["cmd"] as? String) == "stats", let src = req["src"] as? String {
                        let st = try dev.stats(src)
                        answer = "ok " + String(data: try JSONSerialization.data(withJSONObject: st), encoding: .utf8)!
                    } else if (req["cmd"] as? String) == "awb", let src = req["src"] as? String {
                        let st = try dev.awb(src)
                        answer = "ok " + String(data: try JSONSerialization.data(withJSONObject: st), encoding: .utf8)!
                    } else {
                        try dev.render(req)
                    }
                }
            }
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
var wmPath: String? = nil
var wmCorner = "br"
var wmSize = 0.2, wmOpacity = 0.7, wmMargin = 0.03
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
        case "--watermark": wmPath = value()
        case "--wm-corner": wmCorner = value()
        case "--wm-size": wmSize = Double(value()) ?? 0.2
        case "--wm-opacity": wmOpacity = Double(value()) ?? 0.7
        case "--wm-margin": wmMargin = Double(value()) ?? 0.03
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
ctx.saveGState()
switch rotation {
case 90:  ctx.translateBy(x: 0, y: CGFloat(ch)); ctx.rotate(by: -.pi / 2)
case 180: ctx.translateBy(x: CGFloat(cw), y: CGFloat(ch)); ctx.rotate(by: .pi)
case 270: ctx.translateBy(x: CGFloat(cw), y: 0); ctx.rotate(by: .pi / 2)
default: break
}
ctx.draw(image, in: CGRect(x: 0, y: 0, width: iw, height: ih))
ctx.restoreGState()
if let path = wmPath {
    do {
        try Watermark(path: path, corner: wmCorner, size: wmSize, opacity: wmOpacity, margin: wmMargin)
            .draw(in: ctx, width: cw, height: ch)
    } catch let e as WatermarkError { fail(e.message) } catch { fail("watermark non riuscito") }
}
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
