import type { LearningPath, Mission } from "../domain/models";

const pathData: Array<[string, string, string, string, string]> = [
  ["reservations", "Κρατήσεις & κύκλος μίσθωσης", "Reservations & rental lifecycle", "Η ροή από την κράτηση έως την ολοκλήρωση.", "From reservation to rental completion."],
  ["service", "Εξυπηρέτηση πελατών", "Customer service", "Σαφής, ήρεμη και συμπεριληπτική επικοινωνία.", "Clear, calm and inclusive communication."],
  ["pickup", "Παραλαβή οχήματος", "Vehicle pickup", "Δομημένη και ασφαλής εμπειρία παράδοσης.", "A structured and safe handover experience."],
  ["return", "Επιστροφή οχήματος", "Vehicle return", "Συνεπής ροή υποδοχής και ολοκλήρωσης.", "A consistent reception and completion flow."],
  ["inspection", "Έλεγχοι & ζημιές", "Inspections & damage", "Ακριβής παρατήρηση και τεκμηρίωση.", "Accurate observation and documentation."],
  ["fleet", "Διαχείριση στόλου", "Fleet management", "Ορατότητα, προτεραιότητες και διαθεσιμότητα.", "Visibility, priorities and availability."],
  ["readiness", "Καθαρισμός & ετοιμότητα", "Cleaning & readiness", "Σταθερά πρότυπα ετοιμότητας οχημάτων.", "Consistent vehicle-readiness standards."],
  ["commercial", "Προϊόντα & υπηρεσίες", "Products & services", "Κατανόηση αναγκών και υπεύθυνη παρουσίαση.", "Needs discovery and responsible presentation."],
  ["payments", "Πληρωμές & οικονομικές ροές", "Payments & financial flows", "Ακρίβεια, διαφάνεια και ασφαλής διαχείριση.", "Accuracy, transparency and safe handling."],
  ["digital", "Ψηφιακά εργαλεία", "Digital tools", "Αποδοτική χρήση εργαλείων και self-service.", "Efficient use of tools and self-service."],
  ["scenarios", "Σενάρια & επίλυση προβλημάτων", "Scenarios & problem solving", "Ψύχραιμη λήψη αποφάσεων σε σύνθετες στιγμές.", "Calm decisions in complex moments."],
  ["standards", "Πρότυπα, ασφάλεια & συμμόρφωση", "Standards, safety & compliance", "Επαγγελματισμός, ασφάλεια και υπευθυνότητα.", "Professionalism, safety and responsibility."],
];

export const learningPaths: LearningPath[] = pathData.map((item, index) => ({
  id: item[0],
  number: index + 1,
  title: { el: item[1], en: item[2] },
  description: { el: item[3], en: item[4] },
  icon: ["calendar", "heart", "key", "return", "scan", "cars", "spark", "briefcase", "card", "device", "route", "shield"][index],
  modules: [5, 4, 5, 4, 6, 5, 4, 5, 5, 4, 6, 5][index],
}));

export const missions: Mission[] = [
  { id: "daily-3", title: { el: "Καθημερινός ρυθμός", en: "Daily rhythm" }, description: { el: "Απάντησε σε 3 ερωτήσεις.", en: "Answer 3 questions." }, type: "attempts", target: 3, xp: 120 },
  { id: "correct-2", title: { el: "Καθαρή σκέψη", en: "Clear thinking" }, description: { el: "Δώσε 2 σωστές απαντήσεις.", en: "Get 2 answers correct." }, type: "correct", target: 2, xp: 90 },
  { id: "explore-2", title: { el: "Διεύρυνε το πεδίο", en: "Broaden your field" }, description: { el: "Εξασκήσου σε 2 κατηγορίες.", en: "Practice in 2 categories." }, type: "categories", target: 2, xp: 140 },
];

