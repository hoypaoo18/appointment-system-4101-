const password = 'MeridianDemo123!';
const emails = { assistant: 'sarah.mitchell@meridian.com', executive: 'margaret.chen@meridian.com', admin: 'j.alderton@meridian.com' };
const day = offset => new Date(Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) + 'T12:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const input = (overrides = {}) => ({ clientName: 'Cypress QA Client', clientOrg: 'Cypress QA Organization', clientEmail: 'qa@example.test', clientPhone: '09123456789', purpose: 'Cypress QA Meeting', notes: '', executiveId: 'exec-1', date: day(14), startTime: '09:00', duration: 60, ...overrides });
const api = (method, url, body, failOnStatusCode = true) => cy.request({ method, url, body, failOnStatusCode });
const login = (role = 'assistant') => { api('POST', '/api/auth/login', { email: emails[role], password }); cy.visit('/'); cy.get('nav[aria-label="Main navigation"]').should('be.visible'); };
const nav = name => cy.get('nav[aria-label="Main navigation"]').contains('button', new RegExp('^' + name + '$')).click();
const button = name => cy.contains('button', new RegExp('^\\s*' + name + '\\s*$'));
const field = label => cy.contains('label', new RegExp('^' + label)).invoke('attr', 'for').then(id => cy.get(`[id="${id}"]`));
const state = () => api('GET', '/api/state').its('body');
const create = (overrides = {}) => api('POST', '/api/appointments', input(overrides)).its('body.appointment');
const action = (a, kind, changes = {}, expected = 200) => api('POST', `/api/appointments/${a.id}/${kind}`, { updatedAt: a.updatedAt, ...(kind === 'cancel' ? { reason: '' } : {}), ...changes }, false).then(r => { expect(r.status).to.eq(expected); return r.body.appointment; });
const startBooking = () => { cy.get('header').contains('button', 'New Appointment').click(); cy.get('input[placeholder="Client full name"]').should('be.visible'); };
const clientFields = (name = 'Cypress UI Booking') => { cy.get('input[placeholder="Client full name"]').clear().type(name); cy.get('input[placeholder="Company or institution"]').clear().type('Cypress Organization'); cy.get('input[placeholder="email@example.com"]').clear().type('qa@example.test'); cy.get('input[placeholder="+1 (555) 000-0000"]').clear().type('09123456789'); };
const toExecutive = () => { startBooking(); clientFields(); button('Continue').click(); cy.get('input[placeholder^="e.g."]').type('Cypress UI purpose'); button('Continue').click(); };
const toDate = () => { toExecutive(); cy.contains('button', 'Margaret Chen').click(); button('Continue').click(); cy.get('main input[type=date]').should('be.visible'); };
const schedule = (date = day(14), time = '09:00', duration = '60') => { cy.get('main input[type=date]').clear().type(date); field('Duration').select(duration); field('Start Time').select(time); };
const review = () => { toDate(); schedule(); button('Check Availability').click(); button('Continue to Review').should('be.enabled').click(); cy.contains('h3', 'Review Appointment').should('be.visible'); };
const list = (search = '') => { nav('Appointments'); cy.get('input[aria-label="Search appointments"]').clear(); if (search) cy.get('input[aria-label="Search appointments"]').type(search); };
const detail = a => { cy.reload(); list(a.id); cy.get('tbody tr').should('have.length', 1).find('button[aria-label="View"]').click(); cy.contains('h1', a.purpose).should('be.visible'); };

describe('Appointment System Excel regression', () => {
  beforeEach(() => { cy.task('resetQaDatabase'); });
  after(function () {
    if (Cypress.config('isInteractive')) {
      const tests = this.test.parent.tests.map(test => ({ title: test.title, state: test.pending ? 'pending' : test.state || 'unknown' }));
      cy.task('saveInteractiveSummary', tests);
    }
    cy.screenshot('CYPRESS-runner-summary', { capture: 'runner' });
  });
  it('TC-01 build preflight and login load', () => { cy.visit('/'); cy.contains('h1', 'Welcome back').should('be.visible'); cy.get('input[type=email]').should('be.visible'); });
  it('TC-02 all three demo role identities', () => {
    cy.visit('/');
    for (const [name, role] of [['Sarah Mitchell', 'assistant'], ['Margaret Chen', 'executive'], ['James Alderton', 'admin']]) {
      button('Demo accounts').click(); cy.contains('button', name).click(); button('Sign In').click(); cy.get('aside').should('contain', name).and('contain', role); button('Sign Out').click(); cy.contains('h1', 'Welcome back').should('be.visible');
    }
  });
  it('TC-03 blank malformed and arbitrary credentials do not authenticate', () => {
    cy.visit('/'); button('Sign In').click(); cy.get('input[type=email]').then($el => expect($el[0].checkValidity()).to.eq(false));
    cy.get('input[type=email]').type('abc'); cy.get('input[type=password]').type('bad-password'); button('Sign In').click(); cy.get('input[type=email]').then($el => expect($el[0].checkValidity()).to.eq(false));
    cy.get('input[type=email]').clear().type('missing@example.test'); button('Sign In').click(); cy.contains('Invalid email or password').should('be.visible'); api('GET', '/api/state', undefined, false).its('status').should('eq', 401);
  });
  it('TC-04 logout revokes protected state after refresh', () => { login(); button('Sign Out').click(); cy.reload(); cy.contains('h1', 'Welcome back').should('be.visible'); api('GET', '/api/state', undefined, false).its('status').should('eq', 401); });
  it('TC-05 navigation and active section', () => { login(); for (const name of ['Appointments', 'Schedule', 'History', 'Settings', 'Dashboard']) { nav(name); cy.get('header h2').should('have.text', name); cy.get('nav[aria-label="Main navigation"]').contains('button', name).should('have.attr', 'aria-current', 'page'); } });
  it('TC-06 current Manila date and calendar Today', () => { login(); cy.get('.dashboard-date').should('contain', new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date())); nav('Schedule'); cy.get('[aria-label="Next schedule period"]').click(); button('Today').click(); cy.contains('button', /^week$/).should('have.attr', 'aria-pressed', 'true'); });
  it('TC-07 dashboard counters reconcile after create cancel complete and refresh', () => {
    login(); create({ clientName: 'Today count' }).then(a => cy.task('seedTodayCounterFixture', a.id)); create({ date: day(15), clientName: 'Cancel count' }).then(a => action(a, 'cancel'));
    state().then(s => action(s.appointments.find(a => a.status === 'confirmed' && a.date < day(0)), 'complete'));
    cy.reload(); state().then(s => {
      cy.get('[data-metric="total"] .dashboard-stat-value').should('have.text', String(s.appointments.length));
      cy.get('[data-metric="today"] .dashboard-stat-value').should('have.text', String(s.appointments.filter(a => a.date === day(0) && !['completed', 'cancelled'].includes(a.status)).length));
      cy.get('[data-metric="pending"] .dashboard-stat-value').should('have.text', String(s.appointments.filter(a => a.status === 'pending').length));
      for (const status of ['confirmed', 'pending', 'rescheduled', 'completed', 'cancelled']) cy.get(`[data-status="${status}"] [role=progressbar]`).should('have.attr', 'aria-valuetext', `${s.appointments.filter(a => a.status === status).length} of ${s.appointments.length} appointments`);
    });
  });
  it('TC-08 continuous typing retains focus and text', () => { login(); startBooking(); cy.get('input[placeholder="Client full name"]').type('Continuous typing 123').should('have.value', 'Continuous typing 123').and('be.focused'); });
  it('TC-09 blank and whitespace-only required fields', () => { login(); startBooking(); button('Continue').click(); cy.get('[role=alert]').should('have.length', 4); cy.get('main input').each($el => cy.wrap($el).type('   ')); button('Continue').click(); cy.get('[role=alert]').should('have.length', 4); });
  it('TC-10 malformed email rejected and valid format accepted', () => { login(); startBooking(); clientFields(); for (const value of ['abc', 'a@']) { cy.get('input[placeholder="email@example.com"]').clear().type(value); button('Continue').click(); cy.contains('[role=alert]', 'Invalid email').should('be.visible'); } cy.get('input[placeholder="email@example.com"]').clear().type('qa@example.com'); button('Continue').click(); cy.contains('h3', 'Meeting Details').should('be.visible'); });
  it('TC-11 phone format validation', () => { login(); startBooking(); clientFields(); for (const value of ['abc', '---']) { cy.get('input[placeholder="+1 (555) 000-0000"]').clear().type(value); button('Continue').click(); cy.contains('[role=alert]', 'valid phone').should('be.visible'); } cy.get('input[placeholder="+1 (555) 000-0000"]').clear().type('+63 917 123 4567'); button('Continue').click(); cy.contains('h3', 'Meeting Details').should('be.visible'); });
  it('TC-12 boundaries Unicode and apostrophe persistence', () => { login(); startBooking(); cy.get('input[placeholder="Client full name"]').should('have.attr', 'maxlength', '500'); for (const field of ['clientName', 'clientOrg', 'purpose', 'notes']) api('POST', '/api/appointments', input({ [field]: 'X'.repeat(field === 'notes' ? 10001 : 501) }), false).its('status').should('eq', 400); create({ clientName: "José O'Neil 東京" }).then(a => { state().its('appointments').should('deep.include', a); }); });
  it('TC-13 required purpose optional notes', () => { login(); startBooking(); clientFields(); button('Continue').click(); button('Continue').click(); cy.contains('[role=alert]', 'Meeting purpose is required').should('be.visible'); cy.get('input[placeholder^="e.g."]').type('Valid purpose'); button('Continue').click(); cy.contains('h3', 'Select Executive').should('be.visible'); });
  it('TC-14 executive required and each choice retained', () => { login(); toExecutive(); button('Continue').click(); cy.contains('Please select an executive').should('be.visible'); for (const name of ['Margaret Chen', 'Robert Hargrove', 'Victoria Santos']) { cy.contains('button', name).click(); button('Continue').click(); cy.get('main input[type=date]').should('be.visible'); button('Back').click(); cy.contains('button', name).should('be.visible'); } });
  it('TC-15 blank past today and future date validation', () => { login(); toDate(); button('Check Availability').click(); cy.contains('[role=alert]', 'date is required').should('be.visible'); schedule(day(-1)); button('Check Availability').click(); cy.contains('[role=alert]', 'cannot be in the past').should('be.visible'); schedule(day(0)); button('Check Availability').click(); const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', hourCycle: 'h23' }).format(new Date())); if (hour >= 9) { cy.contains('[role=alert]', /future/i).should('be.visible'); button('Check Availability').should('be.visible'); } else button('Continue to Review').should('be.enabled'); schedule(day(14)); button('Check Availability').click(); button('Continue to Review').should('be.enabled'); });
  it('TC-16 six duration end times and office hours', () => { login(); toDate(); schedule(); for (const [minutes, end] of [['15', '9:15 AM'], ['30', '9:30 AM'], ['45', '9:45 AM'], ['60', '10:00 AM'], ['90', '10:30 AM'], ['120', '11:00 AM']]) { field('Duration').select(minutes); cy.get('main').should('contain', end); } schedule(day(14), '17:30', '120'); button('Check Availability').click(); cy.contains('[role=alert]', '8:00 AM').should('be.visible'); for (const a of [input({ startTime: '07:30' }), input({ startTime: '17:30', duration: 120 })]) api('POST', '/api/appointments', a, false).its('status').should('eq', 400); });
  it('TC-17 exact partial containing contained overlap conflicts UI and backend', () => { login(); create(); for (const [startTime, duration] of [['09:00', 60], ['09:30', 60], ['08:30', 120], ['09:15', 15]]) api('POST', '/api/appointments', input({ startTime, duration }), false).its('status').should('eq', 409); cy.reload(); toDate(); schedule(day(14), '09:30'); button('Check Availability').click(); cy.contains('[role=alert]', /conflict/i).should('be.visible'); button('Continue to Review').should('be.disabled'); });
  it('TC-18 adjacent different-executive and cancelled-slot boundaries', () => { login(); create(); create({ startTime: '10:00' }); create({ executiveId: 'exec-2' }); create({ date: day(15) }).then(a => action(a, 'cancel')).then(() => create({ date: day(15) })); });
  it('TC-19 Back Edit preserve values and changed schedule rechecks', () => { login(); create({ startTime: '11:00' }); review(); button('Edit').click(); cy.get('input[placeholder="Client full name"]').should('have.value', 'Cypress UI Booking'); button('Continue').click(); button('Continue').click(); button('Continue').click(); schedule(day(14), '11:00'); button('Check Availability').click(); cy.contains('[role=alert]', /conflict/i).should('be.visible'); });
  it('TC-20 UI booking persists matching list detail and activities', () => { login(); review(); button('Confirm Appointment').click(); cy.contains('h2', 'Appointment Confirmed!').should('be.visible'); state().then(s => { const a = s.appointments.find(a => a.clientName === 'Cypress UI Booking'); expect(a).to.include({ date: day(14), startTime: '09:00', duration: 60 }); expect(s.activityLog.filter(e => e.aptId === a.id).map(e => e.action)).to.include.members(['created', 'confirmed']); button('View Appointment').click(); cy.contains('h1', 'Cypress UI purpose').should('be.visible'); list(a.id); cy.get('tbody tr').should('have.length', 1); }); cy.screenshot('TC-20-booking'); });
  it('TC-21 repeated confirm produces one record and reopened form is empty', () => { login(); review(); button('Confirm Appointment').dblclick(); cy.contains('h2', 'Appointment Confirmed!').should('be.visible'); state().then(s => expect(s.appointments.filter(a => a.clientName === 'Cypress UI Booking').length).to.eq(1)); startBooking(); cy.get('input[placeholder="Client full name"]').should('have.value', ''); });
  it('TC-22 search name organization purpose ID case and empty state', () => { login(); create().then(a => { cy.reload(); for (const term of [a.clientName, a.clientOrg, a.purpose, a.id, a.clientName.toUpperCase()]) { list(term); cy.get('tbody tr').should('have.length', 1).and('contain', a.id); } list('no-match-unique-54321'); cy.get('main').should('contain', 'No appointments'); }); });
  it('TC-23 combined filters and Clear reset', () => { login(); create().then(a => { cy.reload(); list('Cypress'); cy.get('[aria-label="Filter by executive"]').select('exec-1'); cy.get('[aria-label="Filter by date"]').type(a.date); cy.contains('button', /^Confirmed/).click(); cy.get('tbody tr').should('have.length', 1).and('contain', a.id); button('Clear').click(); cy.get('[aria-label="Filter by executive"]').should('have.value', 'all'); cy.get('[aria-label="Filter by date"]').should('have.value', ''); cy.get('[aria-label="Search appointments"]').should('have.value', ''); }); });
  it('TC-24 saved UI edit changes only intended record', () => { login(); create().then(a => { detail(a); button('Edit').click(); button('Continue').click(); cy.get('input[placeholder^="e.g."]').clear().type('Cypress edited purpose'); button('Continue').click(); button('Continue').click(); button('Check Availability').click(); button('Continue to Review').should('be.enabled').click(); cy.contains('button', /Save Changes|Update Appointment/).click(); state().then(s => { expect(s.appointments.find(x => x.id === a.id).purpose).to.eq('Cypress edited purpose'); expect(s.appointments.find(x => x.id === 'APT-001').purpose).to.eq('Q3 Financial Review'); }); }); });
  it('TC-25 reschedule stores new status old date and releases old slot', () => { login(); create().then(a => { action(a, 'reschedule', { date: day(15), startTime: '10:00', duration: 30 }).then(updated => { expect(updated).to.include({ date: day(15), previousDate: day(14), status: 'rescheduled' }); create(); api('POST', '/api/appointments', input({ date: day(15), startTime: '10:00', duration: 30 }), false).its('status').should('eq', 409); state().then(s => expect(s.activityLog.some(e => e.aptId === a.id && e.action === 'rescheduled')).to.eq(true)); }); }); });
  it('TC-26 blank reschedule date prevents confirmation', () => { login(); create().then(a => { detail(a); button('Reschedule').click(); cy.get('[role=dialog] input[type=date]').clear(); cy.get('[role=dialog]').contains('button', 'Check Availability').click(); cy.get('[role=dialog]').invoke('text').should('match', /date|required/i); cy.contains('button', 'Confirm Reschedule').should('not.exist'); }); });
  it('TC-27 reschedule conflict and changes invalidate availability', () => { login(); create({ date: day(15) }); create().then(a => { detail(a); button('Reschedule').click(); cy.get('[role=dialog] input[type=date]').clear().type(day(15)); cy.get('[role=dialog]').contains('button', 'Check Availability').click(); cy.get('[role=dialog]').invoke('text').should('match', /conflict/i); cy.contains('button', 'Confirm Reschedule').should('not.exist'); cy.get('[role=dialog] input[type=date]').clear().type(day(16)); cy.get('[role=dialog]').contains('button', 'Check Availability').click(); button('Confirm Reschedule').should('be.visible'); cy.get('[role=dialog] input[type=date]').clear().type(day(17)); button('Confirm Reschedule').should('not.exist'); }); });
  it('TC-28 Keep Appointment and optional-reason cancellation', () => { login(); create().then(a => { detail(a); cy.get('main').contains('button', /^\s*Cancel\s*$/).click(); button('Keep Appointment').click(); cy.get('[role=dialog]').should('not.exist'); cy.get('main').contains('button', /^\s*Cancel\s*$/).click(); cy.get('[role=dialog]').contains('button', /^\s*Cancel Appointment\s*$/).click(); state().then(s => expect(s.appointments.find(x => x.id === a.id).status).to.eq('cancelled')); nav('History'); cy.get('tbody').should('contain', a.id); create(); }); });
  it('TC-29 allowed completion transitions and future UI guard', () => { login(); create().then(a => { detail(a); cy.get('main').contains('button', /Complete/).click(); cy.get('[role=dialog]').contains('button', /Mark as Completed/).should('be.disabled'); action(a, 'complete', {}, 409); }); state().then(s => { const a = s.appointments.find(a => a.status === 'confirmed' && a.date < day(0)); action(a, 'complete').then(done => action(done, 'complete', {}, 409)); const cancelled = s.appointments.find(a => a.status === 'cancelled'); action(cancelled, 'complete', {}, 409); }); });
  it('TC-30 [partial] stored calendar date and time in runner timezone', () => { login(); nav('Schedule'); const currentMonday = new Date(day(0) + 'T12:00:00Z'); currentMonday.setUTCDate(currentMonday.getUTCDate() - (currentMonday.getUTCDay() + 6) % 7); const weeks = Math.round((currentMonday.getTime() - Date.parse('2026-09-07T12:00:00Z')) / (7 * 86400000)); for (let i = 0; i < weeks; i++) cy.get('[aria-label="Previous schedule period"]').click(); cy.contains('James Whitfield').should('be.visible').click(); cy.get('main').should('contain', 'Sep 8, 2026').and('contain', '9:00 AM'); });
  it('TC-31 calendar navigation Today Day Week and slot prefill', () => { login(); nav('Schedule'); cy.get('[aria-label="Next schedule period"]').click(); cy.get('button.calendar-slot[data-executive="exec-1"][data-state="available"]:not(:disabled)').first().then($b => { const date = $b.attr('data-date'), time = $b.attr('data-time'); cy.wrap($b).click(); clientFields(); button('Continue').click(); cy.get('input[placeholder^="e.g."]').type('Calendar slot booking'); button('Continue').click(); button('Continue').click(); cy.get('main input[type=date]').should('have.value', date); field('Start Time').should('have.value', time); }); });
  it('TC-32 concurrent executive calendar cards independently selectable', () => { login(); create({ date: day(1), clientName: 'Cypress Lane A' }); create({ date: day(1), executiveId: 'exec-2', clientName: 'Cypress Lane B' }); cy.reload(); nav('Schedule'); if (new Date(day(0) + 'T12:00:00Z').getUTCDay() === 0) cy.get('[aria-label="Next schedule period"]').click(); cy.contains('Cypress Lane A').should('be.visible'); cy.contains('Cypress Lane B').should('be.visible'); });
  it('TC-33 role permissions UI and backend', () => { for (const role of ['executive', 'admin']) { login(role); cy.get('header').contains('button', 'New Appointment').should('not.exist'); api('POST', '/api/appointments', input(), false).its('status').should('eq', 403); nav('Schedule'); cy.get('main').contains('h1', 'Schedule').should('be.visible'); } login(); create(); });
  it('TC-34 History final statuses search filters Clear and detail', () => { login(); create().then(a => { action(a, 'cancel', { reason: 'Cypress cancellation' }); cy.reload(); nav('History'); cy.get('[aria-label="Search appointment history"]').type(a.clientName); cy.get('[aria-label="Filter history by status"]').select('cancelled'); cy.get('[aria-label="Filter history by date"]').type(a.date); cy.get('tbody tr').should('have.length', 1).and('contain', a.id); cy.get('tbody button[aria-label="View Details"]').click(); cy.get('main').should('contain', 'Cypress cancellation'); }); });
  it('TC-35 password negative inputs do not report success', () => { login(); nav('Settings'); button('Account').click(); cy.intercept('POST', '/api/auth/password').as('passwordRequest'); button('Update Password').click(); cy.wait('@passwordRequest').its('response.statusCode').should('eq', 400); cy.contains('New password must contain').should('be.visible'); cy.get('[aria-label="New Password"]').type('NewLocalTest123!').should('have.value', 'NewLocalTest123!'); cy.get('[aria-label="Confirm New Password"]').type('Different123!').should('have.value', 'Different123!'); button('Update Password').click(); cy.contains('[data-sonner-toast]', 'New passwords do not match').should('be.visible'); cy.get('[aria-label="Confirm New Password"]').clear().type('NewLocalTest123!'); cy.get('[aria-label="Current Password"]').type('Incorrect123!'); button('Update Password').click(); cy.wait('@passwordRequest').its('response.statusCode').should('eq', 400); cy.contains('Current password is incorrect').should('be.visible'); api('GET', '/api/state').its('status').should('eq', 200); });
  it('TC-36 saved Day and duration preferences apply after refresh', () => { login(); nav('Settings'); button('Preferences').click(); cy.get('.settings-preferences-fields').contains('button', /^day$/).click(); cy.get('.settings-preferences-fields select').select('30'); button('Save Preferences').click(); cy.contains('Preferences saved').should('be.visible'); nav('Schedule'); cy.contains('button', /^day$/).should('have.attr', 'aria-pressed', 'true'); cy.reload(); nav('Schedule'); cy.contains('button', /^day$/).should('have.attr', 'aria-pressed', 'true'); cy.screenshot('TC-36-saved-day-view', { capture: 'viewport' }); toDate(); field('Duration').should('have.value', '30'); cy.screenshot('TC-36-saved-preferences'); });
  it('TC-37 inactive user rejected and reactivation restores login', () => { login('admin'); api('PUT', '/api/users/user-1/active', { active: false }); cy.clearCookies(); api('POST', '/api/auth/login', { email: emails.assistant, password }, false).its('status').should('eq', 401); login('admin'); api('PUT', '/api/users/user-1/active', { active: true }); login(); });
  it('TC-38 [partial] phone tablet desktop responsive reachability', () => { login(); for (const width of [375, 390, 768, 1440]) { cy.viewport(width, 900); cy.document().then(doc => expect(doc.documentElement.scrollWidth).to.be.at.most(width + 1)); cy.get('nav[aria-label="Mobile navigation"], nav[aria-label="Main navigation"]').filter(':visible').should('have.length', 1); } cy.viewport(390, 844); cy.screenshot('TC-38-mobile'); });
  it.skip('TC-39 [manual] complete keyboard and assistive-technology accessibility audit', () => {});
  it('TC-40 record and preferences retained through refresh', () => { login(); create().then(a => { api('PUT', '/api/preferences', { calendarView: 'day', duration: 45 }); cy.reload(); list(a.id); cy.get('tbody tr').should('have.length', 1); state().its('preferences').should('deep.include', { calendarView: 'day', duration: 45 }); }); });
  it('TC-41 [partial] independent session persistence stale write and notifications', () => { login(); create().then(a => { cy.clearCookies(); login(); state().then(s => expect(s.appointments.some(x => x.id === a.id)).to.eq(true)); api('PUT', '/api/appointments/' + a.id, { ...a, purpose: 'Second session update' }); api('PUT', '/api/appointments/' + a.id, { ...a, purpose: 'Stale overwrite' }, false).its('status').should('eq', 409); api('GET', '/api/notifications').its('body.entries').should('have.length.greaterThan', 0); api('POST', '/api/notifications/read-all', {}); api('GET', '/api/notifications').its('body.unread').should('eq', 0); }); });
  it('TC-42 Forgot Password request confirmation message and reset link in test inbox', () => {
    const decodeMail = raw => raw.replace(/=\r?\n/g, '').replaceAll('=3D', '=');
    const waitForMail = (predicate, attempts = 20) => cy.task('getTestInbox').then(messages => {
      const found = messages.find(predicate);
      if (found) return found;
      if (attempts <= 0) throw new Error('Expected email did not arrive in local test inbox');
      return cy.wait(250).then(() => waitForMail(predicate, attempts - 1));
    });
    const clientEmail = 'tc42-client@example.test';
    api('POST', '/api/auth/register', { name: 'TC42 QA Client', email: clientEmail, password: 'Tc42ClientPass123!', organization: 'QA Org', phone: '09171234567' }).its('status').should('eq', 201);
    cy.clearCookies();
    cy.visit('/');
    cy.intercept('POST', '/api/auth/forgot-password').as('forgotRequest');
    button('Forgot password\\?').click();
    cy.get('[role=dialog]').should('be.visible').find('input[type=email]').clear().type(clientEmail);
    cy.get('[role=dialog]').contains('button', 'Send reset link').click();
    cy.wait('@forgotRequest').its('response.statusCode').should('eq', 202);
    cy.get('[role=dialog] [role=status]').should('contain', 'If an eligible client account uses this email, you will receive a reset link.');
    waitForMail(m => m.to.includes(`<${clientEmail}>`) && m.raw.includes('Subject: Reset your Meridian password')).then(mail => {
      const decoded = decodeMail(mail.raw);
      expect(decoded).to.match(/\/#reset=[a-f0-9]{64}/);
    });
  });
  it('TC-43 Password reset show/hide toggle, sign in with new password, reject expired and used links', () => {
    const decodeMail = raw => raw.replace(/=\r?\n/g, '').replaceAll('=3D', '=');
    const waitForMail = (predicate, attempts = 20) => cy.task('getTestInbox').then(messages => {
      const found = messages.find(predicate);
      if (found) return found;
      if (attempts <= 0) throw new Error('Expected reset email did not arrive in local test inbox');
      return cy.wait(250).then(() => waitForMail(predicate, attempts - 1));
    });
    const clientEmail = 'tc43-client@example.test';
    const oldPassword = 'Tc43OldPassword123!';
    const newPassword = 'Tc43NewPassword456!';
    api('POST', '/api/auth/register', { name: 'TC43 QA Client', email: clientEmail, password: oldPassword, organization: 'QA Org', phone: '09171234567' }).its('status').should('eq', 201);
    cy.clearCookies();
    api('POST', '/api/auth/forgot-password', { email: clientEmail }).its('status').should('eq', 202);
    waitForMail(m => m.to.includes(`<${clientEmail}>`) && m.raw.includes('Subject: Reset your Meridian password')).then(mail => {
      const token = /\/#reset=([a-f0-9]{64})/.exec(decodeMail(mail.raw))[1];
      // Verify expired link rejection
      cy.task('setPasswordResetExpiry', { email: clientEmail, expiresAt: 1 });
      api('POST', '/api/auth/reset-password', { token, password: newPassword }, false).then(r => {
        expect(r.status).to.eq(400);
        expect(r.body.error).to.match(/invalid or expired/i);
      });
      // Restore valid expiry and complete reset through UI with Show/Hide verification
      cy.task('setPasswordResetExpiry', { email: clientEmail, expiresAt: Date.now() + 600000 });
      cy.visit(`/#reset=${token}`);
      cy.get('[role=dialog]').should('contain', 'Choose a new password');
      cy.get('#reset-password').should('have.attr', 'type', 'password').type(newPassword);
      cy.get('button[aria-label="Show new password"]').click();
      cy.get('#reset-password').should('have.attr', 'type', 'text');
      cy.get('button[aria-label="Hide new password"]').click();
      cy.get('#reset-password').should('have.attr', 'type', 'password');
      cy.get('#reset-password-confirm').should('have.attr', 'type', 'password').type(newPassword);
      cy.get('button[aria-label="Show confirm new password"]').click();
      cy.get('#reset-password-confirm').should('have.attr', 'type', 'text');
      cy.get('button[aria-label="Hide confirm new password"]').click();
      cy.get('#reset-password-confirm').should('have.attr', 'type', 'password');
      cy.intercept('POST', '/api/auth/reset-password').as('resetSubmit');
      cy.get('[role=dialog]').contains('button', 'Reset password').click();
      cy.wait('@resetSubmit').its('response.statusCode').should('eq', 200);
      cy.contains('[role=status]', 'Password updated. Sign in with your new password.').should('be.visible');
      // Old password rejected; new password signs in
      api('POST', '/api/auth/login', { email: clientEmail, password: oldPassword }, false).its('status').should('eq', 401);
      cy.get('#login-email').clear().type(clientEmail);
      cy.get('#login-password').clear().type(newPassword);
      button('Sign In').click();
      cy.contains('main h1', /good morning/i).should('be.visible');
      // Reusing already-used token is rejected
      api('POST', '/api/auth/reset-password', { token, password: 'AnotherNewPassword789!' }, false).then(r => {
        expect(r.status).to.eq(400);
        expect(r.body.error).to.match(/invalid or expired/i);
      });
    });
  });
  it('TC-44 Reschedule email returns client appointment to Pending with new date and time', () => {
    const decodeMail = raw => raw.replace(/=\r?\n/g, '').replaceAll('=3D', '=');
    const waitForMail = (predicate, attempts = 30) => cy.task('getTestInbox').then(messages => {
      const found = messages.find(predicate);
      if (found) return found;
      if (attempts <= 0) throw new Error('Expected reschedule email did not arrive in local test inbox');
      return cy.wait(300).then(() => waitForMail(predicate, attempts - 1));
    });
    const clientEmail = 'tc44-client@example.test';
    const clientPass = 'Tc44ClientPass123!';
    const oldDate = day(14);
    const newDate = day(16);
    const expectedDate = new Intl.DateTimeFormat('en-US', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }).format(new Date(`${newDate}T12:00:00+08:00`));
    api('POST', '/api/auth/register', { name: 'TC44 Reschedule Client', email: clientEmail, password: clientPass, organization: 'QA Org', phone: '09171234567' }).its('status').should('eq', 201);
    api('POST', '/api/appointments', input({ clientName: 'TC44 Reschedule Client', clientEmail, purpose: 'TC44 Schedule Change', date: oldDate, startTime: '09:00', duration: 30 })).then(r => {
      expect(r.status).to.eq(201);
      const createdApt = r.body.appointment;
      expect(createdApt.status).to.eq('pending');
      // Admin approves so appointment is Confirmed before reschedule
      cy.clearCookies();
      api('POST', '/api/auth/login', { email: emails.admin, password });
      api('POST', `/api/appointments/${createdApt.id}/approve`, { updatedAt: createdApt.updatedAt }).then(appRes => {
        const confirmedApt = appRes.body.appointment;
        expect(confirmedApt.status).to.eq('confirmed');
        cy.task('clearTestInbox');
        // Client logs in and reschedules to newDate at 14:30 (2:30 PM)
        cy.clearCookies();
        api('POST', '/api/auth/login', { email: clientEmail, password: clientPass });
        api('POST', `/api/appointments/${confirmedApt.id}/reschedule`, { updatedAt: confirmedApt.updatedAt, date: newDate, startTime: '14:30', duration: 30, reason: 'Client requested afternoon slot' }).then(resRes => {
          expect(resRes.status).to.eq(200);
          expect(resRes.body.appointment).to.include({ status: 'pending', date: newDate, startTime: '14:30' });
        });
        cy.visit('/');
        cy.get('[data-metric="pending"] .dashboard-stat-value').should('have.text', '1');
        cy.get('[data-status="pending"]').should('contain', 'Pending');
        waitForMail(m => m.to.includes(`<${clientEmail}>`) && decodeMail(m.raw).includes('We received your request to change the schedule')).then(mail => {
          const decoded = decodeMail(mail.raw);
          expect(decoded).to.include(expectedDate);
          expect(decoded).to.include('2:30 PM');
          expect(decoded).to.include('3:00 PM');
          expect(decoded).not.to.include('9:00 AM');
        });
      });
    });
  });
  it('TC-45 No-show Assistant marks eligible appointment as No-show and verifies saved in History', () => {
    login('assistant');
    state().then(s => {
      const eligible = s.appointments.find(a => a.status === 'confirmed' && a.date < day(0));
      expect(eligible, 'seeded past confirmed appointment').to.exist;
      detail(eligible);
      button('Record No-show').click();
      cy.get('[role=dialog]').should('contain', 'Record No-show');
      cy.get('[role=dialog]').contains('button', 'Confirm No-show').should('be.disabled');
      cy.get('[role=dialog] textarea').type('Client did not attend scheduled meeting');
      cy.intercept('POST', `/api/appointments/${eligible.id}/no-show`).as('recordNoShow');
      cy.get('[role=dialog]').contains('button', 'Confirm No-show').should('be.enabled').click();
      cy.wait('@recordNoShow').its('response.statusCode').should('eq', 200);
      cy.contains('No-show reason:').should('be.visible');
      cy.contains('Client did not attend scheduled meeting').should('be.visible');
      cy.reload();
      nav('Appointment History');
      cy.get('[aria-label="Filter history by status"]').select('no-show');
      cy.get('[aria-label="Search appointment history"]').type(eligible.id);
      cy.get('tbody tr').should('have.length', 1).and('contain', 'No-show').find(`button[title="${eligible.id}"]`).should('exist');
      cy.get('tbody button[aria-label="View Details"]').click();
      cy.get('main').should('contain', 'No-show').and('contain', 'Client did not attend scheduled meeting');
    });
  });
});
