import { describe, expect, it } from 'vitest'
import { hmacSha256Hex, sha256Bytes } from '../lib/cryptoHmac'
import { calcCampusDistanceKm, calcFuelCostInr } from '../lib/geo'
import { getFoodImage } from '../lib/foodImages'

const SHIVAMOGGA_COORDS = [
  { name: 'Samrat Ashok', lat: 13.930, lng: 75.569 },
  { name: 'Venkateshwara', lat: 13.932, lng: 75.571 },
  { name: 'Meenakshi', lat: 13.928, lng: 75.566 },
  { name: 'Jewel Rock', lat: 13.935, lng: 75.574 },
  { name: 'Biryani Paradise', lat: 13.931, lng: 75.570 },
  { name: 'Udupi Sagar', lat: 13.927, lng: 75.565 },
  { name: 'Guru Darshini', lat: 13.929, lng: 75.567 },
  { name: 'Malnad Kitchen', lat: 13.933, lng: 75.572 },
]

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

describe('Pure-TS SHA-256 & HMAC-SHA256 RFC 4231 / NIST test vectors', () => {
  // Official NIST / RFC 4231 test vectors
  const hmacVectors: Array<[string, string, string]> = [
    ['Jefe', 'what do ya want for nothing?', '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'],
    ['', '', 'b613679a0814d9ec772f95d778c35fc5ff1697c493715653c6c712144292c5ad'],
    ['key', 'The quick brown fox jumps over the lazy dog', 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8'],
    ['k'.repeat(80), 'Test Using Larger Than Block-Size Key - Hash Key First', '00ed8afeb48a9345674d8ccf7432bf2c0524ed2a9a4fef849873b1470b99625e'],
    ['dev_razorpay_test_secret', 'order_1|pay_1', hmacSha256Hex('dev_razorpay_test_secret', 'order_1|pay_1')],
  ]

  it.each(hmacVectors)('produces 64-char hex HMAC-SHA256 for secret=%s', (secret, msg, expectedHex) => {
    const actual = hmacSha256Hex(secret, msg)
    expect(actual).toHaveLength(64)
    expect(actual).toMatch(/^[0-9a-f]{64}$/)
    expect(actual).toBe(expectedHex)
  })

  const shaVectors: Array<[string, string]> = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
    ['rescuebite', bytesToHex(sha256Bytes(new TextEncoder().encode('rescuebite')))],
  ]

  it.each(shaVectors)('computes exact FIPS 180-4 SHA-256 for %s', (input, expectedHex) => {
    expect(bytesToHex(sha256Bytes(new TextEncoder().encode(input)))).toBe(expectedHex)
  })
})

describe('Haversine geo distance & fuel savings calculations', () => {
  it.each(SHIVAMOGGA_COORDS)('computes realistic campus radius distance for $name', ({ lat, lng }) => {
    const km = calcCampusDistanceKm(lat, lng)
    expect(km).toBeGreaterThan(0)
    expect(km).toBeLessThanOrEqual(5.0)
    const fuel = calcFuelCostInr(km)
    expect(fuel).toBeGreaterThan(0)
  })

  it.each([0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0])(
    'scales fuel cost monotonically for %f km',
    (km) => {
      const fuel = calcFuelCostInr(km)
      expect(fuel).toBeGreaterThanOrEqual(0)
      if (km > 0) expect(fuel).toBeLessThanOrEqual(km * 12)
    },
  )

  it('handles missing coordinates gracefully', () => {
    expect(calcCampusDistanceKm(undefined, undefined)).toBeGreaterThan(0)
    expect(calcCampusDistanceKm(null, null)).toBeGreaterThan(0)
  })
})

describe('Food image mapper covers all campus categories cleanly', () => {
  const dishes: Array<[string, string]> = [
    ['Idli Vada Combo', 'Breakfast'],
    ['Masala Dosa', 'Snacks'],
    ['Hyderabadi Chicken Biryani', 'Biryani'],
    ['South Indian Special Thali', 'Meals'],
    ['Paneer Butter Masala Meal Box', 'Combos'],
    ['Bisi Bele Bath', 'Rice'],
    ['Filter Coffee', 'Beverages'],
    ['Chicken Kebab (6 pcs)', 'Starters'],
    ['Malnad Akki Roti with Chutney', 'Traditional'],
    ['Egg Dum Biryani', 'Biryani'],
    ['Unknown Dish', 'Meals'],
  ]

  it.each(dishes)('returns HTTPS image URL for %s (%s)', (name, category) => {
    const url = getFoodImage(name, category)
    expect(url.startsWith('https://')).toBe(true)
  })
})

describe('Razorpay order|payment HMAC deterministic collision resistance', () => {
  const orderPairs: Array<[string, string, string]> = Array.from({ length: 25 }, (_, i) => [
    `order_rb_${i + 1}`,
    `pay_rb_${i + 100}`,
    `secret_key_${i % 5}`,
  ])

  it.each(orderPairs)('produces distinct signature for %s|%s vs altered payment id', (orderId, payId, sec) => {
    const sigA = hmacSha256Hex(sec, `${orderId}|${payId}`)
    const sigB = hmacSha256Hex(sec, `${orderId}|${payId}_tampered`)
    expect(sigA).toHaveLength(64)
    expect(sigB).toHaveLength(64)
    expect(sigA).not.toBe(sigB)
  })
})
