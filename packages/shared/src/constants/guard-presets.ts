/** Ready-made topic sets owners can start from (Assistant > Topics). */
export const GUARD_PRESETS: Record<
  'restaurant' | 'clinic' | 'shop' | 'real_estate' | 'salon' | 'education' | 'services',
  { label: string; summary: string; allowed: string; avoid: string }
> = {
  restaurant: {
    label: 'Restaurant',
    summary: 'A restaurant serving dine-in, takeaway and delivery.',
    allowed: 'menu and dishes, prices and deals, ingredients and allergies, table reservations, takeaway and delivery orders, delivery areas and time, opening hours, location, catering and events, payment methods, complaints about orders',
    avoid: 'recipes and cooking instructions, other restaurants, medical or diet advice',
  },
  clinic: {
    label: 'Clinic',
    summary: 'A medical or dental clinic.',
    allowed: 'doctors and specialities, services and treatments offered, consultation fees, appointments and availability, clinic timings, location, reports collection, insurance and payment, preparation before a visit, complaints',
    avoid: 'diagnosing symptoms, prescribing or dosing medicines, emergencies (tell them to call emergency services), other clinics',
  },
  shop: {
    label: 'Shop',
    summary: 'A shop selling products in store and online.',
    allowed: 'products, sizes, colours and variants, prices and discounts, stock and availability, orders, delivery and shipping, returns and exchanges, warranty, payment methods, store location and hours, complaints',
    avoid: 'competitor products and prices, unrelated shopping advice',
  },
  real_estate: {
    label: 'Real estate',
    summary: 'A real estate agency for buying, selling and renting property.',
    allowed: 'listed properties, prices and rent, locations and areas we cover, property size and features, site visits and viewings, booking and payment plans, documents needed, selling or listing a property with us, office location and hours',
    avoid: 'legal or tax advice, mortgage guarantees, properties not handled by us',
  },
  salon: {
    label: 'Salon or spa',
    summary: 'A salon or spa offering beauty and wellness services.',
    allowed: 'services and treatments, prices and packages, appointments and availability, stylists and therapists, products used and sold, home service, location and hours, gift vouchers, cancellations, complaints',
    avoid: 'medical skin or hair diagnosis, other salons',
  },
  education: {
    label: 'Education',
    summary: 'A school, academy or training institute.',
    allowed: 'courses and programs, fees and scholarships, admissions and eligibility, class timings and schedule, teachers, online or in-person classes, campus location, certificates, enrollment process, complaints',
    avoid: 'solving homework or assignments, writing essays, exam answers, general tutoring in the chat',
  },
  services: {
    label: 'Services',
    summary: 'A business providing professional or home services.',
    allowed: 'services offered, pricing and quotes, booking and scheduling, service areas, how the service works, timelines, payment, warranty or guarantee, past work, complaints',
    avoid: 'doing the work in the chat (for example writing code or documents), free consulting unrelated to booking a service',
  },
};
