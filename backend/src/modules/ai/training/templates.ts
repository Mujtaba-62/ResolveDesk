/**
 * Compositional templates: department-specific objects x problems x locations.
 * They model the shared vocabulary real complaints in one department have
 * (printers, invoices, leave requests...). Each generated combination is its
 * own seed for splitting, and the evaluation also reports accuracy on the
 * hand-written seeds alone as a harder, vocabulary-shift test.
 */
export const TEMPLATES: Record<string, { objects: string[]; problems: string[] }> = {
  IT: {
    objects: ['laptop', 'desktop computer', 'printer', 'Wi-Fi network', 'VPN', 'email account', 'password', 'monitor', 'software application', 'file server', 'network connection', 'student portal', 'login account', 'operating system update', 'webcam', 'docking station'],
    problems: ['is not working', 'keeps crashing', 'will not connect', 'shows an error message', 'is extremely slow', 'stopped responding after the update', 'cannot be accessed', 'needs to be reinstalled', 'keeps disconnecting', 'asks for my password repeatedly'],
  },
  FACILITIES: {
    objects: ['air conditioning', 'heating system', 'ceiling light', 'toilet', 'water pipe', 'door', 'window', 'elevator', 'radiator', 'carpet', 'sink', 'ventilation fan', 'roof', 'electrical socket', 'staircase', 'classroom furniture'],
    problems: ['is broken', 'is leaking water', 'needs repair', 'is making a loud noise', 'does not work', 'is damaged and unsafe', 'needs maintenance', 'has stopped working completely', 'is dirty and needs cleaning', 'is cracked'],
  },
  FINANCE: {
    objects: ['invoice', 'salary payment', 'expense claim', 'reimbursement', 'purchase order', 'refund', 'tuition fee', 'payslip', 'budget allocation', 'supplier payment', 'bank transfer', 'grant payment', 'travel advance', 'fee receipt', 'tax deduction', 'payment portal'],
    problems: ['has not been paid', 'shows the wrong amount', 'is overdue', 'was charged twice', 'has not been processed', 'needs approval from finance', 'is missing from my account', 'was rejected without explanation', 'has an incorrect deduction', 'needs to be corrected'],
  },
  HR: {
    objects: ['annual leave request', 'employment contract', 'performance review', 'sick leave record', 'job offer letter', 'training enrolment', 'probation review', 'staff benefits', 'recruitment process', 'working hours schedule', 'employee record', 'promotion decision', 'pension enrolment', 'maternity leave', 'disciplinary process', 'onboarding'],
    problems: ['has not been approved', 'contains incorrect details', 'is delayed', 'needs to be discussed with HR', 'seems unfair', 'was never completed', 'needs an update from HR', 'is causing a dispute with my manager', 'was handled without consultation', 'requires clarification from human resources'],
  },
  ADMINISTRATION: {
    objects: ['transcript', 'enrolment certificate', 'course registration', 'exam timetable', 'student record', 'graduation application', 'ID card', 'academic certificate', 'class schedule', 'admission application', 'room booking', 'official letter', 'attendance record', 'thesis submission', 'records request', 'office appointment'],
    problems: ['has not been issued', 'contains a mistake', 'is still pending', 'needs to be corrected by the registrar', 'was lost by the office', 'cannot be submitted online', 'shows the wrong information', 'requires a signature from administration', 'has a deadline approaching', 'was not processed by the student office'],
  },
  SECURITY: {
    objects: ['access card', 'phishing email', 'security camera', 'door alarm', 'stolen laptop', 'suspicious login', 'building entrance', 'visitor badge', 'malware alert', 'compromised account', 'data breach', 'lost keys', 'intruder alarm', 'unauthorised visitor', 'gate barrier', 'confidential document'],
    problems: ['needs to be reported to security', 'is a possible security incident', 'was detected this morning', 'is not functioning', 'has been compromised', 'is a safety and security concern', 'needs immediate investigation', 'was found unattended', 'triggered a security warning', 'requires security to deactivate it'],
  },
};

export const LOCATIONS = ['in building A', 'in the main office', 'in room 204', 'on the second floor', 'in the library', 'at the reception', 'in the science block', 'in our department', '', '', ''];
