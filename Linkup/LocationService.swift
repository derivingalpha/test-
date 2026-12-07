import Foundation
import CoreLocation

/// GPS + compass. GPS needs no internet; it just needs a view of the sky.
final class LocationService: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published private(set) var location: CLLocation?
    @Published private(set) var heading: Double?
    @Published private(set) var status: CLAuthorizationStatus = .notDetermined

    var sharingEnabled = true
    private let manager = CLLocationManager()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 2
        manager.headingFilter = 4
        status = manager.authorizationStatus
    }

    func start() {
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            manager.startUpdatingLocation()
            if CLLocationManager.headingAvailable() { manager.startUpdatingHeading() }
        default:
            break
        }
    }

    func stop() {
        manager.stopUpdatingLocation()
        manager.stopUpdatingHeading()
    }

    /// What we attach to outgoing packets: only a reasonably fresh, reasonably accurate fix.
    var sharedPoint: GeoPoint? {
        guard sharingEnabled, let loc = location, loc.horizontalAccuracy >= 0, loc.horizontalAccuracy < 80,
              Date().timeIntervalSince(loc.timestamp) < 300 else { return nil }
        return GeoPoint(latitude: loc.coordinate.latitude, longitude: loc.coordinate.longitude, accuracy: loc.horizontalAccuracy)
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let s = manager.authorizationStatus
        DispatchQueue.main.async {
            self.status = s
            if s == .authorizedWhenInUse || s == .authorizedAlways { self.start() }
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        DispatchQueue.main.async { self.location = last }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        let h = newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading
        DispatchQueue.main.async { self.heading = h }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}

enum Geo {
    static func bearing(from a: CLLocationCoordinate2D, to b: CLLocationCoordinate2D) -> Double {
        let lat1 = a.latitude * .pi / 180
        let lat2 = b.latitude * .pi / 180
        let dLon = (b.longitude - a.longitude) * .pi / 180
        let y = sin(dLon) * cos(lat2)
        let x = cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(dLon)
        let deg = atan2(y, x) * 180 / .pi
        return (deg + 360).truncatingRemainder(dividingBy: 360)
    }

    static func compass(_ degrees: Double) -> String {
        let names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        let idx = Int((degrees + 22.5) / 45) % 8
        return names[max(0, idx)]
    }

    static func distanceText(_ meters: Double) -> String {
        if meters < 10 { return "here" }
        if meters < 1000 { return "\(Int((meters / 5).rounded() * 5)) m" }
        return String(format: "%.1f km", meters / 1000)
    }
}
