describe('Appointment System hosted regression', () => {
  const runTag = 'QA-' + Date.now();
  let qaName, caseNumber, unrelatedBefore, originalPreferences, originalTimezone;
  const created = new Set();
  after(function () {
    cy.task('domainSaveSummary',this.test.parent.tests.map(t=>({title:t.title,state:t.pending?'pending':t.state||'unknown'})));
    cy.screenshot('CYPRESS-domain-summary',{capture:'runner'});
  });
  beforeEach(function () { caseNumber=Number(/TC-(\d+)/.exec(this.currentTest.title)[1]); qaName=runTag+'-'+caseNumber; });
  afterEach(function () {
    cy.screenshot('TC-'+String(caseNumber).padStart(2,'0')+'-domain-result',{capture:'viewport'});
    if(originalTimezone)cy.then(()=>Cypress.automation('remote:debugger:protocol',{command:'Emulation.setTimezoneOverride',params:{timezoneId:originalTimezone}})).then(()=>{originalTimezone=null;});
    if (!created.size && !originalPreferences && ![20,21].includes(caseNumber)) return;
    cy.task('domainAccountLogin','Sarah Mitchell',{log:false}).then(credentials => cy.request({method:'POST',url:'/api/auth/login',body:credentials,log:false}));
    state().then(s => {
      for(const a of s.appointments) if(a.clientName===qaName)created.add(a.id);
      const records=s.appointments.filter(a=>created.has(a.id)&&!['cancelled','completed'].includes(a.status));
      for(const a of records) { expect(a.clientName).to.include(runTag); action(a,'cancel'); }
    });
    if(originalPreferences) { api('PUT','/api/preferences',originalPreferences); }
    cy.then(()=>{ created.clear(); originalPreferences=null; });
  });
  const api=(method,url,body,failOnStatusCode=true)=>cy.request({method,url,body,failOnStatusCode});
  const state=()=>api('GET','/api/state').its('body');
  const input=(overrides={})=>({clientName:qaName,clientOrg:'Cypress QA Organization',clientEmail:'qa@example.test',clientPhone:'09123456789',purpose:'Cypress QA Meeting',notes:'Automated QA test '+runTag,executiveId:'exec-1',date:day(14),startTime:'09:00',duration:60,...overrides});
  const create=(overrides={})=>api('POST','/api/appointments',input(overrides)).then(r=>{ const a=r.body.appointment; created.add(a.id); return a; });
  const action=(a,kind,changes={},expected=200)=>{ expect(created.has(a.id),'only modify this run QA records').to.eq(true); return api('POST',`/api/appointments/${a.id}/${kind}`,{updatedAt:a.updatedAt,...(kind==='cancel'?{reason:'Cypress QA cleanup'}:{}),...changes},false).then(r=>{expect(r.status).to.eq(expected);return r.body.appointment;}); };
  const nav=name=>cy.contains('nav button',new RegExp('^\\s*'+(name==='History'?'Appointment History':name)+'\\s*$')).click();
  const list=(search='')=>{nav('Appointments');cy.get('[aria-label="Search appointments"]').clear();if(search)cy.get('[aria-label="Search appointments"]').type(search);};
  const detail=a=>{cy.reload();list(a.id);cy.get('tbody tr').should('have.length',1).find('button[aria-label="View"]').click();cy.contains('h1',a.purpose).should('be.visible');};
  const schedule=(date=day(14),time='09:00',duration='60')=>{cy.get('main input[type=date]').clear().type(date);field('Duration').select(duration);field('Start Time').select(time);};
  const review=()=>{toDate();schedule();button('Check Availability').click();button('Continue to Review').should('be.enabled').click();cy.contains('h3','Review Appointment').should('be.visible');};
  const login = (name = 'Sarah Mitchell') => {
    cy.clearCookies();
    cy.intercept('GET','/api/auth/me').as('loginInitialIdentity');
    cy.intercept('GET','/api/auth/config').as('loginInitialConfig');
    cy.visit('/');
    cy.wait(['@loginInitialIdentity','@loginInitialConfig']);
    cy.intercept('POST','/api/auth/login').as('domainLoginResponse');
    cy.task('domainAccountLogin', name, { log: false }).then(({ email, password }) => {
      cy.get('input[type=email]').should('not.be.disabled').clear(); cy.get('input[type=email]').should('not.be.disabled').type(email, { log: false });
      cy.get('input[type=password]').should('not.be.disabled').clear(); cy.get('input[type=password]').should('not.be.disabled').type(password, { log: false });
      cy.contains('button', /^\s*sign in\s*$/i).click();
    });
    cy.wait('@domainLoginResponse',{responseTimeout:60000}).its('response.statusCode').should('eq',200);
    cy.contains(name,{timeout:30000}).should('be.visible');
  };
  const button = name => cy.contains('button', new RegExp('^\\s*' + name + '\\s*$'));
  const startBooking = () => { cy.get('header').contains('button', 'New Appointment').click(); cy.get('input[placeholder="Client full name"]').should('be.visible'); };
  const clientFields = (name = qaName) => {
    cy.get('input[placeholder="Client full name"]').clear().type(name);
    cy.get('input[placeholder="Company or institution"]').clear().type('Cypress QA Organization');
    cy.get('input[placeholder="email@example.com"]').clear().type('qa@example.test');
    cy.get('input[placeholder="+1 (555) 000-0000"]').clear().type('09123456789');
  };
  const toDate = () => { startBooking(); clientFields(); button('Continue').click(); cy.get('input[placeholder^="e.g."]').type('Cypress UI purpose'); button('Continue').click(); cy.contains('button', 'Margaret Chen').click(); button('Continue').click(); cy.get('main input[type=date]').should('be.visible'); };
  const day = offset => new Date(Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) + 'T12:00:00Z') + (offset + (caseNumber>=17 ? 50+caseNumber*4 : 0)) * 86400000).toISOString().slice(0, 10);
  const nearDay = offset => new Date(Date.parse(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
  const calendarAtDate = date => {
    nav('Schedule');cy.contains('button',/^week$/i).click();button('Today').click();
    const monday=value=>{const d=new Date(value+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.getTime();};
    const weeks=Math.round((monday(date)-monday(nearDay(0)))/604800000);
    for(let n=0;n<Math.abs(weeks);n++)cy.get(`[aria-label="${weeks<0?'Previous':'Next'} schedule period"]`).click();
    cy.get(`.calendar-slot[data-date="${date}"]`).should('have.length.greaterThan',0);
  };
  const field = label => cy.contains('label', new RegExp('^' + label)).invoke('attr', 'for').then(id => cy.get(`[id="${id}"]`));
  it('TC-01 validated production build and hosted login load', () => {
    cy.task('domainBuildEvidence').then(build=>{
      expect(build.productionBuild).to.eq('passed');
      cy.request('/deployment.json').its('body').then(marker=>{expect(marker.build).to.eq(build.build);expect(marker.commit).to.include(build.commit);});
    });
    cy.visit('/');cy.contains('h1',/welcome back/i).should('be.visible');cy.get('input[type=email]').should('be.visible');cy.get('input[type=password]').should('be.visible');cy.screenshot('TC-01-domain-login');
  });
  it('TC-02 production role identities and role-specific UI', () => {
    for(const[name,role]of [['Sarah Mitchell','assistant'],['Margaret Chen','executive'],['James Alderton','admin']]){
      login(name);api('GET','/api/auth/me').its('body.user').should('include',{name,role});
      cy.get(`aside[aria-label="${role} sidebar"]`).should('be.visible');
      cy.get('header').contains('button','New Appointment').should(role==='assistant'?'be.visible':'not.exist');
      cy.contains('button',/sign out/i).click();cy.contains('h1',/welcome back/i).should('be.visible');
    }
  });
  it('TC-03 blank malformed and arbitrary login credentials are rejected', () => {
    cy.visit('/');cy.contains('button',/sign in/i).click();
    cy.get('input[type=email]').then(el=>{expect(el[0].checkValidity()).to.eq(false);expect(el[0].validationMessage).not.to.eq('');});
    cy.get('input[type=email]').type('invalid-email');cy.get('input[type=password]').type('InvalidPassword!123');
    cy.get('input[type=email]').then(el=>expect(el[0].checkValidity()).to.eq(false));
    for(const body of [{email:'',password:''},{email:'invalid-email',password:'invalid'}])api('POST','/api/auth/login',body,false).then(r=>{expect([400,401]).to.include(r.status);expect(r.body.error).to.be.a('string').and.not.eq('');});
    cy.get('input[type=email]').clear().type(runTag.toLowerCase()+'-unknown@example.test');
    cy.intercept('POST','/api/auth/login').as('invalidLogin');cy.contains('button',/sign in/i).click();
    cy.wait('@invalidLogin').its('response.statusCode').should('eq',401);cy.contains(/Invalid email or password/i).should('be.visible');
    api('GET','/api/auth/me').its('body.user').should('eq',null);api('GET','/api/state',undefined,false).its('status').should('eq',401);
  });
  it('TC-04 logout revokes session after refresh', () => {
    login(); cy.contains('button', /sign out/i).click(); cy.reload();
    cy.contains('h1', /welcome back/i).should('be.visible');
    cy.request({ url: '/api/state', failOnStatusCode: false }).its('status').should('eq', 401);
  });
  it('TC-05 all assistant destinations and active navigation item', () => {
    login();for(const name of ['Appointments','Schedule','History','Settings','Dashboard']){
      nav(name);const label=name==='History'?'Appointment History':name;
      cy.get('header').should('contain',label);
      cy.contains('nav[aria-label="Main navigation"] button',new RegExp('^\\s*'+label+'\\s*$')).should('have.attr','aria-current','page');
      cy.get('nav[aria-label="Main navigation"] button[aria-current="page"]').should('have.length',1);
    }
  });
  it('TC-06 dashboard date and calendar Today use current Manila date', () => {
    login();
    const today = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());
    cy.contains(today, { matchCase: false }).should('be.visible');
    nav('Schedule');cy.contains('button',/^day$/i).click();button('Today').click();cy.get(`.calendar-slot[data-date="${nearDay(0)}"]`).should('have.length.greaterThan',0);
    cy.get('[aria-label="Next schedule period"]').click();cy.get(`.calendar-slot[data-date="${nearDay(1)}"]`).should('have.length.greaterThan',0);
    button('Today').click();cy.get(`.calendar-slot[data-date="${nearDay(0)}"]`).should('have.length.greaterThan',0);
  });
  it('TC-07 [partial: dashboard counters after create cancel and reload]', () => {
    login();const reconcile=()=>state().then(s=>{
      cy.reload();nav('Dashboard');
      const metrics={total:s.appointments.length,today:s.appointments.filter(a=>a.date===nearDay(0)&&a.status!=='cancelled').length,pending:s.appointments.filter(a=>a.status==='pending').length,upcoming:s.appointments.filter(a=>['pending','confirmed','rescheduled'].includes(a.status)&&Date.parse(a.date+'T'+a.startTime+':00+08:00')>Date.now()).length};
      for(const[name,value]of Object.entries(metrics))cy.get(`[data-metric="${name}"] .dashboard-stat-value`).should('have.text',String(value));
      for(const status of ['confirmed','pending','rescheduled','completed','cancelled','no-show'])cy.get(`.dashboard-status-item[data-status="${status}"] [role=progressbar]`).should('have.attr','aria-valuetext',`${s.appointments.filter(a=>a.status===status).length} of ${s.appointments.length} appointments`);
    });
    reconcile();create().then(a=>{reconcile();action(a,'cancel').then(()=>reconcile());});
  });
  it('TC-08 continuous typing retains focus and text', () => { login(); startBooking(); cy.get('input[placeholder="Client full name"]').type('Continuous typing 123').should('have.value', 'Continuous typing 123').and('be.focused'); });
  it('TC-09 blank and whitespace-only required fields', () => { login(); startBooking(); button('Continue').click(); cy.get('[role=alert]').should('have.length', 4); cy.get('main input').each(el => cy.wrap(el).type('   ')); button('Continue').click(); cy.get('[role=alert]').should('have.length', 4); });
  it('TC-10 malformed email rejected and valid format accepted', () => { login(); startBooking(); clientFields(); for (const value of ['abc', 'a@']) { cy.get('input[placeholder="email@example.com"]').clear().type(value); button('Continue').click(); cy.contains('[role=alert]', 'Invalid email').should('be.visible'); } cy.get('input[placeholder="email@example.com"]').clear().type('qa@example.com'); button('Continue').click(); cy.contains('h3', 'Meeting Details').should('be.visible'); });
  it('TC-11 phone format validation', () => { login(); startBooking(); clientFields(); for (const value of ['abc', '---']) { cy.get('input[placeholder="+1 (555) 000-0000"]').clear().type(value); button('Continue').click(); cy.contains('[role=alert]', 'valid phone').should('be.visible'); } cy.get('input[placeholder="+1 (555) 000-0000"]').clear().type('+63 917 123 4567'); button('Continue').click(); cy.contains('h3', 'Meeting Details').should('be.visible'); });
  it('TC-12 text limits Unicode apostrophes and saved boundaries', () => {
    login();startBooking();
    const text=(qaName+" José O'Neil 東京 ").padEnd(500,'x');
    for(const placeholder of ['Client full name','Company or institution']){
      cy.get(`input[placeholder="${placeholder}"]`).should('have.attr','maxlength','500');
      cy.get(`input[placeholder="${placeholder}"]`).type(text+'x',{delay:0}).should('have.value',text);
    }
    cy.get('input[placeholder="email@example.com"]').type('qa@example.test');cy.get('input[placeholder="+1 (555) 000-0000"]').type('09123456789');button('Continue').click();
    cy.get('input[placeholder^="e.g."]').type(text+'x',{delay:0}).should('have.value',text);
    cy.get('main textarea').should('have.attr','maxlength','10000');
    for(const changes of [{clientName:text+'x'},{clientOrg:text+'x'},{purpose:text+'x'},{notes:'x'.repeat(10001)}])api('POST','/api/appointments',input(changes),false).its('status').should('eq',400);
    const values={clientName:text,clientOrg:text,purpose:text,notes:("東京 O'Neil ").padEnd(10000,'n')};
    create(values).then(a=>{cy.reload();state().then(s=>expect(s.appointments.find(x=>x.id===a.id)).to.include(values));detail(a);cy.get('main').should('contain',text);});
    cy.document().then(doc=>expect(doc.documentElement.scrollWidth).to.be.at.most(1441));
  });
  it('TC-13 required purpose optional notes', () => { login(); startBooking(); clientFields(); button('Continue').click(); button('Continue').click(); cy.contains('[role=alert]', 'Meeting purpose is required').should('be.visible'); cy.get('input[placeholder^="e.g."]').type('Valid purpose'); button('Continue').click(); cy.contains('h3', 'Select Executive').should('be.visible'); });
  it('TC-14 executive required and each choice retained', () => { login(); startBooking(); clientFields(); button('Continue').click(); cy.get('input[placeholder^="e.g."]').type('Cypress QA purpose'); button('Continue').click(); button('Continue').click(); cy.contains('Please select an executive').should('be.visible'); for (const name of ['Margaret Chen', 'Robert Hargrove', 'Victoria Santos']) { cy.contains('button', name).click(); button('Continue').click(); cy.get('main input[type=date]').should('be.visible'); button('Back').click(); cy.contains('button', name).should('be.visible'); } });
  it('TC-15 blank past today and future date validation', () => {
    login();toDate();button('Check Availability').click();cy.contains('[role=alert]','date is required').should('be.visible');
    schedule(day(-1));button('Check Availability').click();cy.contains('[role=alert]','cannot be in the past').should('be.visible');
    schedule(nearDay(0),'17:30','15');button('Check Availability').click();
    if(Date.now()<Date.parse(nearDay(0)+'T17:30:00+08:00')){
      button('Continue to Review').should('be.enabled');button('Back').click();
    }else cy.contains('[role=alert]',/future|past/i).should('be.visible');
    schedule(day(14));button('Check Availability').click();button('Continue to Review').should('be.enabled');
  });
  it('TC-16 required start time six end times and office-hour boundaries', () => {
    login();toDate();cy.get('main input[type=date]').type(day(14));button('Check Availability').click();cy.contains('[role=alert]','Start time is required').should('be.visible');field('Start Time').select('09:00');
    for(const[minutes,end]of [['15','9:15 AM'],['30','9:30 AM'],['45','9:45 AM'],['60','10:00 AM'],['90','10:30 AM'],['120','11:00 AM']]){
      field('Duration').select(minutes);cy.get('main').should('contain',end);api('POST','/api/availability',input({duration:Number(minutes)})).its('body.available').should('eq',true);
    }
    field('Start Time').select('17:30');button('Check Availability').click();cy.contains('[role=alert]',/8:00 AM.*6:00 PM/).should('be.visible');
    api('POST','/api/availability',input({startTime:'17:30',duration:120}),false).its('status').should('eq',400);
    api('POST','/api/availability',input({startTime:''}),false).its('status').should('eq',400);
  });
  it('TC-17 exact partial containing contained overlap conflicts UI and backend', () => { login(); create(); for (const [startTime, duration] of [['09:00', 60], ['09:30', 60], ['08:30', 120], ['09:15', 15]]) api('POST', '/api/appointments', input({ startTime, duration }), false).its('status').should('eq', 409); cy.reload(); toDate(); schedule(day(14), '09:30'); button('Check Availability').click(); cy.contains('[role=alert]', /conflict/i).should('be.visible'); button('Continue to Review').should('be.disabled'); });
  it('TC-18 adjacent different-executive and cancelled-slot boundaries', () => { login(); create(); create({ startTime: '10:00' }); create({ executiveId: 'exec-2' }); create({ date: day(15) }).then(a => action(a, 'cancel')).then(() => create({ date: day(15) })); });
  it('TC-19 Back Review Edit preserve values and changed schedules recheck', () => {
    login();startBooking();clientFields();button('Continue').click();cy.get('input[placeholder^="e.g."]').type('Cypress QA purpose');button('Back').click();cy.get('input[placeholder="Client full name"]').should('have.value',qaName);cy.get('input[placeholder="email@example.com"]').should('have.value','qa@example.test');
    create({startTime:'11:00'});button('Continue').click();cy.get('input[placeholder^="e.g."]').clear().type('Cypress UI purpose');button('Continue').click();cy.contains('button','Margaret Chen').click();button('Continue').click();schedule();button('Check Availability').click();button('Continue to Review').should('be.enabled').click();button('Edit').click();
    cy.get('input[placeholder="Client full name"]').should('have.value',qaName);button('Continue').click();cy.get('input[placeholder^="e.g."]').should('have.value','Cypress UI purpose');button('Continue').click();button('Continue').click();schedule(day(14),'11:00');button('Check Availability').click();cy.contains('[role=alert]',/conflict/i).should('be.visible');button('Continue to Review').should('be.disabled');
  });
  it('TC-20 UI booking persists matching list detail and activities', () => { login(); review(); button('Confirm Appointment').click(); cy.contains('h2', 'Appointment Confirmed!').should('be.visible'); state().then(s => { const a = s.appointments.find(a => a.clientName === qaName); expect(a).to.include({ date: day(14), startTime: '09:00', duration: 60 }); expect(s.activityLog.filter(e => e.aptId === a.id).map(e => e.action)).to.include.members(['created', 'confirmed']); button('View Appointment').click(); cy.contains('h1', 'Cypress UI purpose').should('be.visible'); list(a.id); cy.get('tbody tr').should('have.length', 1); }); cy.screenshot('TC-20-booking'); });
  it('TC-21 repeated confirm produces one record and reopened form is empty', () => { login(); review(); button('Confirm Appointment').dblclick(); cy.contains('h2', 'Appointment Confirmed!').should('be.visible'); state().then(s => expect(s.appointments.filter(a => a.clientName === qaName).length).to.eq(1)); startBooking(); cy.get('input[placeholder="Client full name"]').should('have.value', ''); });
  it('TC-22 search name organization purpose ID case and empty state', () => {
    login();create({clientOrg:qaName+' Org',purpose:qaName+' Purpose'}).then(a=>{cy.reload();for(const term of [a.clientName,a.clientOrg,a.purpose,a.id,a.clientName.toUpperCase(),a.clientName.toLowerCase()]){list(term);cy.get('tbody tr').should('have.length',1).find(`button[title="${a.id}"]`).should('exist');}list(qaName+'-no-match');cy.get('main').should('contain','No appointments');});
  });
  it('TC-23 status executive date and search filters combine and Clear resets', () => {
    login();create().then(a=>{create({executiveId:'exec-2'});create({date:day(15)});cy.reload();list(qaName);cy.get('[aria-label="Filter by executive"]').select('exec-1');cy.get('[aria-label="Filter by date"]').type(a.date);cy.contains('button',/^Confirmed/).click();cy.get('tbody tr').should('have.length',1).find(`button[title="${a.id}"]`).should('exist');cy.contains('button',/^Pending/).click();cy.get('main').should('contain','No appointments');button('Clear').click();cy.get('[aria-label="Filter by executive"]').should('have.value','all');cy.get('[aria-label="Filter by date"]').should('have.value','');cy.get('[aria-label="Search appointments"]').should('have.value','');state().then(s=>cy.get('tbody tr').should('have.length',s.appointments.length));});
  });
  it('TC-24 saved UI edit changes only intended record', () => { login(); state().then(s => { unrelatedBefore=s.appointments.map(x=>[x.id,x.purpose]); }); create().then(a => { detail(a); button('Edit').click(); button('Continue').click(); cy.get('input[placeholder^="e.g."]').clear().type('Cypress edited purpose'); button('Continue').click(); button('Continue').click(); button('Check Availability').click(); button('Continue to Review').should('be.enabled').click(); cy.intercept('PUT', '/api/appointments/*').as('saveEdit'); cy.contains('button', /Save Changes|Update Appointment/).click(); cy.wait('@saveEdit').its('response.statusCode').should('eq',200); state().then(s => { expect(s.appointments.find(x => x.id === a.id).purpose).to.eq('Cypress edited purpose'); expect(s.appointments.filter(x => x.id !== a.id).map(x => [x.id,x.purpose])).to.deep.eq(unrelatedBefore); }); }); });
  it('TC-25 reschedule stores new status old date and releases old slot', () => { login(); create().then(a => { action(a, 'reschedule', { date: day(15), startTime: '10:00', duration: 30 }).then(updated => { expect(updated).to.include({ date: day(15), previousDate: day(14), status: 'rescheduled' }); create(); api('POST', '/api/appointments', input({ date: day(15), startTime: '10:00', duration: 30 }), false).its('status').should('eq', 409); state().then(s => expect(s.activityLog.some(e => e.aptId === a.id && e.action === 'rescheduled')).to.eq(true)); }); }); });
  it('TC-26 blank reschedule date prevents confirmation', () => { login(); create().then(a => { detail(a); button('Reschedule').click(); cy.get('[role=dialog] input[type=date]').clear(); cy.get('[role=dialog]').contains('button', 'Check Availability').click(); cy.get('[role=dialog]').invoke('text').should('match', /date|required/i); cy.contains('button', 'Confirm Reschedule').should('not.exist'); }); });
  it('TC-27 reschedule conflict and changes invalidate availability', () => { login(); create({ date: day(15) }); create().then(a => { detail(a); button('Reschedule').click(); cy.get('[role=dialog] input[type=date]').clear().type(day(15)); cy.get('[role=dialog]').contains('button', 'Check Availability').click(); cy.get('[role=dialog]').invoke('text').should('match', /conflict/i); cy.contains('button', 'Confirm Reschedule').should('not.exist'); cy.get('[role=dialog] input[type=date]').clear().type(day(16)); cy.get('[role=dialog]').contains('button', 'Check Availability').click(); button('Confirm Reschedule').should('be.visible'); cy.get('[role=dialog] input[type=date]').clear().type(day(17)); button('Confirm Reschedule').should('not.exist'); }); });
  it('TC-28 Keep Appointment and required-reason cancellation', () => {
    login();
    const cancelButton = () => cy.get('[role=dialog]').contains('button', /^\s*Cancel Appointment\s*$/);
    const confirmCancellation = (record, reason) => {
      cy.intercept('POST', `/api/appointments/${record.id}/cancel`).as('cancelAppointment');
      cancelButton().should('be.enabled').click();
      cy.wait('@cancelAppointment').its('response.statusCode').should('eq', 200);
      state().then(s => {
        expect(s.appointments.find(x => x.id === record.id)).to.include({status:'cancelled',cancellationReason:reason});
        expect(s.activityLog.some(e => e.aptId === record.id && e.action === 'cancelled')).to.eq(true);
      });
      nav('History');
      cy.get(`tbody button[title="${record.id}"]`).should('be.visible');
    };
    create().then(a => {
      detail(a);
      cy.get('main').contains('button', /^\s*Cancel\s*$/).click();
      button('Keep Appointment').click();
      cy.get('[role=dialog]').should('not.exist');
      state().then(s => expect(s.appointments.find(x => x.id === a.id)).to.deep.eq(a));
      cy.get('main').contains('button', /^\s*Cancel\s*$/).click();
      cancelButton().should('be.disabled');
      for (const reason of ['', '   ']) api('POST', `/api/appointments/${a.id}/cancel`, {updatedAt:a.updatedAt,reason}, false).its('status').should('eq',400);
      state().then(s => expect(s.appointments.find(x => x.id === a.id)).to.deep.eq(a));
      cy.get('#cancellation-reason').should('have.attr','required');
      cy.get('#cancellation-reason').select('Other');
      cancelButton().should('be.disabled');
      cy.get('[aria-label="Other cancellation reason"]').type('   ');
      cancelButton().should('be.disabled');
      cy.screenshot('TC-28-required-reason');
      cy.get('[aria-label="Other cancellation reason"]').clear().type('  Cypress QA custom cancellation  ');
      confirmCancellation(a, 'Cypress QA custom cancellation');
      create().then(b => {
        detail(b);
        cy.get('main').contains('button', /^\s*Cancel\s*$/).click();
        cy.get('#cancellation-reason').select('Client requested cancellation');
        confirmCancellation(b, 'Client requested cancellation');
        create();
      });
    });
  });
  it('TC-29 [partial: future and cancelled completion rejected]', () => {
    login();create().then(a=>{detail(a);cy.get('main').contains('button',/Complete/).click();cy.get('[role=dialog]').contains('button',/Mark as Completed/).should('be.disabled');action(a,'complete',{},409);action(a,'cancel').then(cancelled=>action(cancelled,'complete',{},409));});
  });
  it('TC-30 stored calendar date and time in Manila and UTC Day and Week views', () => {
    login();cy.window().then(w=>{originalTimezone=w.Intl.DateTimeFormat().resolvedOptions().timeZone;});
    state().then(s=>{
      const a=s.appointments.find(x=>x.id==='APT-001');expect(a,'original date fixture').to.include({date:'2026-09-08',startTime:'09:00'});
      for(const timezoneId of ['Asia/Manila','UTC']){
        cy.then(()=>Cypress.automation('remote:debugger:protocol',{command:'Emulation.setTimezoneOverride',params:{timezoneId}}));
        cy.reload();cy.window().then(w=>expect(w.Intl.DateTimeFormat().resolvedOptions().timeZone).to.eq(timezoneId));
        calendarAtDate(a.date);
        cy.contains('button.calendar-appointment',a.clientName).scrollIntoView().should('be.visible').and('have.attr','title').and('contain','9:00 AM');
        cy.contains('button.calendar-appointment',a.clientName).click();cy.get('main').should('contain','Sep 8, 2026').and('contain','9:00 AM');
        calendarAtDate(a.date);cy.contains('button',/^day$/i).click();
        const weekday=value=>(new Date(value+'T12:00:00Z').getUTCDay()+6)%7;
        const days=weekday(a.date)-weekday(nearDay(0));
        for(let n=0;n<Math.abs(days);n++)cy.get(`[aria-label="${days<0?'Previous':'Next'} schedule period"]`).click();
        cy.get(`.calendar-slot[data-date="${a.date}"]`).should('have.length.greaterThan',0);cy.contains('button.calendar-appointment',a.clientName).scrollIntoView().should('be.visible');
        cy.screenshot('TC-30-'+timezoneId.replace('/','-'));
      }
    });
  });
  it('TC-31 calendar Today previous next Day Week and empty-slot prefill', () => {
    login();nav('Schedule');cy.contains('button',/^week$/i).click();button('Today').click();
    cy.get('[aria-label="Next schedule period"]').click();cy.get('[aria-label="Previous schedule period"]').click();
    cy.contains('button',/^day$/i).click().should('have.attr','aria-pressed','true');button('Today').click();cy.get(`.calendar-slot[data-date="${nearDay(0)}"]`).should('have.length.greaterThan',0);
    cy.contains('button',/^week$/i).click().should('have.attr','aria-pressed','true');cy.get('[aria-label="Next schedule period"]').click();
    cy.get('button.calendar-slot[data-executive="exec-1"][data-state="available"]:not(:disabled)').first().then(el=>{
      const date=el.attr('data-date'),time=el.attr('data-time');cy.wrap(el).scrollIntoView().click();clientFields();button('Continue').click();cy.get('input[placeholder^="e.g."]').type('Cypress slot prefill');button('Continue').click();cy.contains('button','Margaret Chen').should('have.class','bg-blue-50/80');button('Continue').click();cy.get('main input[type=date]').should('have.value',date);field('Start Time').should('have.value',time);button('Check Availability').click();button('Continue to Review').should('be.enabled');
    });
  });
  it('TC-32 simultaneous executive calendar cards are independently selectable', () => {
    login();create({date:nearDay(1),clientName:qaName+' Lane A'}).then(a=>create({date:nearDay(1),executiveId:'exec-2',clientName:qaName+' Lane B'}).then(b=>{
      for(const record of [a,b]){calendarAtDate(record.date);cy.contains('button.calendar-appointment',a.clientName).scrollIntoView().should('be.visible');cy.contains('button.calendar-appointment',b.clientName).scrollIntoView().should('be.visible');cy.contains('button.calendar-appointment',record.clientName).click();cy.get('main').should('contain',record.clientName).and('contain',record.executiveId==='exec-1'?'Margaret Chen':'Robert Hargrove');}
    }));
  });
  it('TC-33 executive and admin booking denied assistant calendar and API creation allowed', () => {
    for(const name of ['Margaret Chen','James Alderton']){login(name);cy.get('header').contains('button','New Appointment').should('not.exist');api('POST','/api/appointments',input(),false).its('status').should('eq',403);nav('Schedule');cy.get('[aria-label="Next schedule period"]').click();cy.get('button.calendar-slot[data-state="available"]').should('have.length.greaterThan',0).each(el=>expect(el[0].disabled).to.eq(true));cy.contains('button',/sign out/i).click();}
    login();create();cy.get('header').contains('button','New Appointment').should('be.visible');nav('Schedule');cy.get('[aria-label="Next schedule period"]').click();cy.get('button.calendar-slot[data-state="available"]:not(:disabled)').first().scrollIntoView().click();cy.get('input[placeholder="Client full name"]').should('be.visible');
  });
  it('TC-34 History final statuses search filters Clear and detail', () => { login(); create().then(a => { action(a, 'cancel', { reason: 'Cypress cancellation' }); cy.reload(); nav('History'); cy.get('[aria-label="Search appointment history"]').type(a.clientName); cy.get('[aria-label="Filter history by status"]').select('cancelled'); cy.get('[aria-label="Filter history by date"]').type(a.date); cy.get('tbody tr').should('have.length', 1); cy.get(`tbody button[title="${a.id}"]`).should('exist'); cy.get('tbody button[aria-label="View Details"]').click(); cy.get('main').should('contain', 'Cypress cancellation'); }); });
  it('TC-35 blank mismatch and wrong-current-password errors preserve the real password', () => {
    login();nav('Settings');button('Account').click();let requests=0;cy.intercept('POST','/api/auth/password',()=>{requests++;}).as('passwordRequest');button('Update Password').click();cy.wait('@passwordRequest').its('response.statusCode').should('eq',400);cy.contains('New password must contain').should('be.visible');
    cy.get('[aria-label="New Password"]').type('QA-Negative-Only!123');cy.get('[aria-label="Confirm New Password"]').type('Different!123');button('Update Password').click();cy.contains('[data-sonner-toast]','New passwords do not match').should('be.visible');cy.then(()=>expect(requests).to.eq(1));
    cy.get('[aria-label="Confirm New Password"]').clear().type('QA-Negative-Only!123');cy.get('[aria-label="Current Password"]').type('Intentionally-Wrong!123');button('Update Password').click();cy.wait('@passwordRequest').its('response.statusCode').should('eq',400);cy.contains('Current password is incorrect').should('be.visible');cy.contains('[data-sonner-toast]','Password updated').should('not.exist');login();
  });
  it('TC-36 saved Day and duration preferences apply after refresh', () => { login(); state().then(s=>{ originalPreferences=s.preferences; }); nav('Settings'); button('Preferences').click(); cy.get('.settings-preferences-fields').contains('button', /^day$/).click(); cy.get('.settings-preferences-fields select').select('30'); button('Save Preferences').click(); cy.contains('Preferences saved').should('be.visible'); nav('Schedule'); cy.contains('button', /^day$/).should('have.attr', 'aria-pressed', 'true'); cy.reload(); nav('Schedule'); cy.contains('button', /^day$/).should('have.attr', 'aria-pressed', 'true'); cy.screenshot('TC-36-saved-day-view', { capture: 'viewport' }); toDate(); field('Duration').should('have.value', '30'); cy.screenshot('TC-36-saved-preferences'); });
  it('TC-37 dedicated QA client deactivation and reactivation', () => {
    const credentials={email:runTag.toLowerCase()+'-deactivation@example.test',password:'QaOnly!'+runTag+'A9'};
    cy.request({method:'POST',url:'/api/auth/register',body:{...credentials,name:'Cypress QA Deactivation '+runTag,organization:'QA Test Only',phone:'09123456789'},log:false}).then(r=>{
      expect(r.status).to.eq(201);expect(r.body.verificationRequired).to.eq(false);
      const id=r.body.user.id;
      login('James Alderton');
      api('PUT',`/api/users/${id}/active`,{active:false});
      cy.clearCookies();
      cy.request({method:'POST',url:'/api/auth/login',body:credentials,failOnStatusCode:false,log:false}).its('status').should('eq',401);
      login('James Alderton');api('PUT',`/api/users/${id}/active`,{active:true});
      cy.clearCookies();
      cy.request({method:'POST',url:'/api/auth/login',body:credentials,log:false}).its('status').should('eq',200);
      login('James Alderton');api('PUT',`/api/users/${id}/active`,{active:false});
    });
  });
  it('TC-38 [partial: responsive navigation booking and reachable controls]', () => {
    login();startBooking();for(const width of [375,390,768,1440]){
      cy.viewport(width,900);cy.document().then(doc=>expect(doc.documentElement.scrollWidth).to.be.at.most(width+1));cy.get('nav[aria-label="Mobile navigation"], nav[aria-label="Main navigation"]').filter(':visible').should('have.length',1);
      cy.get('input[placeholder="Client full name"]').scrollIntoView().should('be.visible');button('Continue').scrollIntoView().should('be.visible').click();cy.get('[role=alert]').should('have.length',4);
    }cy.viewport(390,844);cy.screenshot('TC-38-domain-mobile');
  });
  it.skip('TC-39 [manual] complete keyboard and assistive-technology accessibility audit', () => {});
  it('TC-40 changed appointment and saved preferences survive navigation and reload', () => {
    login();state().then(s=>{originalPreferences=s.preferences;});create().then(a=>{
      api('PUT','/api/appointments/'+a.id,{...a,purpose:qaName+' persisted edit'}).its('status').should('eq',200);api('PUT','/api/preferences',{calendarView:'day',duration:45});nav('Settings');nav('Dashboard');cy.reload();list(a.id);cy.get('tbody tr').should('have.length',1).and('contain',qaName+' persisted edit');state().then(s=>{expect(s.appointments.find(x=>x.id===a.id).purpose).to.eq(qaName+' persisted edit');expect(s.preferences).to.include({calendarView:'day',duration:45});});nav('Settings');button('Preferences').click();cy.get('.settings-preferences-fields select').should('have.value','45');cy.get('.settings-preferences-fields').contains('button',/^day$/).should('have.attr','aria-pressed','true');
    });
  });
  it('TC-41 backend persistence real credentials multi-user writes and delivered email reminders', () => {
    const deliveryUrl='/api/admin/email-delivery';
    const actions=['confirmed','reminder','cancelled'];
    const findSent=(pending,page=1,found=new Map())=>cy.request({
      url:deliveryUrl,qs:{status:'sent',page},log:false,
    }).its('body').then(outbox=>{
      expect(outbox.smtp.configured,'SMTP configured').to.eq(true);
      const remaining=pending.filter(notice=>{
        const entry=outbox.entries.find(row=>row.id===notice.id);
        if(entry)found.set(notice.action,{entry,page});
        return !entry;
      });
      if(!remaining.length)return found;
      if(page*25>=outbox.total||!outbox.entries.length)
        throw Error('TC-41 could not find sent outbox entries for: '+remaining.map(n=>n.action).join(', '));
      return findSent(remaining,page+1,found);
    });
    cy.request({url:'/deployment.json',headers:{'Cache-Control':'no-cache'}}).its('body').then(deployment=>{
      expect(deployment.build,'live deployment build').to.be.a('string').and.not.be.empty;
      return cy.task('domainEmailEvidence',deployment,{log:false});
    }).then(evidence=>{
      for(const key of ['realCredentials','independentSessionPersistence','multiUserState','staleWriteRejected','confirmationSmtpAccepted','reminderSmtpAccepted','cancellationSmtpAccepted','confirmationInboxVerified','reminderInboxVerified','cancellationInboxVerified','reminderContentMatchesAppointment'])expect(evidence.checks[key],key).to.eq(true);
      const pending=actions.map(kind=>{
        const notice=evidence.notifications.find(n=>n.action===kind);
        expect(notice?.id,`${kind} notification ID`).to.be.a('string').and.not.be.empty;
        return notice;
      });
      login('James Alderton');
      api('GET','/api/state').its('body.appointments').then(records=>{
        const record=records.find(a=>a.id===evidence.appointment.id);
        expect(record,'persisted QA appointment').to.include({status:'cancelled',purpose:evidence.tag});
      });
      return findSent(pending).then(found=>{
        for(const kind of actions){
          const {entry}=found.get(kind);
          expect(entry.status,`${kind} outbox status`).to.eq('sent');
          expect(entry.recipient.toLowerCase(),`${kind} recipient`).to.eq(evidence.recipient.toLowerCase());
        }
        const reminderPage=found.get('reminder').page;
        cy.intercept({method:'GET',pathname:deliveryUrl,query:{status:'sent'}}).as('tc41SentPage');
        nav('Email Delivery');
        cy.get('[aria-label="Delivery status"]').select('sent');
        cy.wait('@tc41SentPage').its('response.statusCode').should('eq',200);
        for(let page=2;page<=reminderPage;page++){
          button('Next').should('be.enabled').click();
          cy.wait('@tc41SentPage').its('response.statusCode').should('eq',200);
        }
        const recipient=found.get('reminder').entry.recipient;
        cy.get('tbody tr').should(rows=>{
          expect([...rows].some(row=>row.textContent.includes('Upcoming appointment reminder')&&
            row.textContent.includes(recipient)),'reminder and recipient in the same delivery row').to.eq(true);
        });
        cy.screenshot('TC-41-actual-smtp-outbox');
      });
    });
  });
  it('TC-42 [partial: Forgot Password request confirmation message on hosted login; test-inbox link delivery verified locally]', () => {
    cy.clearCookies();
    cy.visit('/');
    cy.intercept('POST', '/api/auth/forgot-password').as('domainForgot');
    button('Forgot password\\?').click();
    cy.get('[role=dialog]').should('be.visible').find('input[type=email]').clear().type(runTag.toLowerCase() + '-tc42@example.test');
    cy.get('[role=dialog]').contains('button', 'Send reset link').click();
    cy.wait('@domainForgot').its('response.statusCode').should('eq', 202);
    cy.get('[role=dialog] [role=status]').should('contain', 'If an eligible client account uses this email, you will receive a reset link.');
    cy.get('[role=dialog]').contains('button', 'Back to sign in').click();
  });
  it('TC-43 [partial: Password reset show/hide toggle and invalid/expired link rejection; full reset round-trip verified locally]', () => {
    cy.clearCookies();
    cy.visit('/#reset=' + 'a'.repeat(64));
    cy.get('[role=dialog]').should('contain', 'Choose a new password');
    cy.get('#reset-password').should('have.attr', 'type', 'password').type('QaResetCheck!123');
    cy.get('button[aria-label="Show new password"]').click();
    cy.get('#reset-password').should('have.attr', 'type', 'text');
    cy.get('button[aria-label="Hide new password"]').click();
    cy.get('#reset-password').should('have.attr', 'type', 'password');
    cy.get('#reset-password-confirm').should('have.attr', 'type', 'password').type('QaResetCheck!123');
    cy.get('button[aria-label="Show confirm new password"]').click();
    cy.get('#reset-password-confirm').should('have.attr', 'type', 'text');
    cy.get('button[aria-label="Hide confirm new password"]').click();
    cy.get('#reset-password-confirm').should('have.attr', 'type', 'password');
    cy.intercept('POST', '/api/auth/reset-password').as('domainReset');
    cy.get('[role=dialog]').contains('button', 'Reset password').click();
    cy.wait('@domainReset').its('response.statusCode').should('eq', 400);
    cy.get('[role=dialog] [role=alert]').should('contain', 'invalid or expired');
  });
  it('TC-44 [partial: Reschedule returns client appointment to Pending with new date/time notification snapshot; rendered SMTP body verified locally]', () => {
    const credentials = { email: runTag.toLowerCase() + '-tc44@example.test', password: 'QaTc44!' + runTag + 'A9' };
    const oldDate = day(14);
    const newDate = day(16);
    cy.clearCookies();
    cy.request({ method: 'POST', url: '/api/auth/register', body: { ...credentials, name: 'Cypress QA Reschedule ' + runTag, organization: 'QA Test Only', phone: '09123456789' }, log: false }).then(reg => {
      expect(reg.status).to.eq(201);
      const clientId = reg.body.user.id;
      api('POST', '/api/appointments', input({ clientName: 'Cypress QA Reschedule ' + runTag, clientEmail: credentials.email, purpose: qaName + ' Reschedule Check', date: oldDate, startTime: '09:00', duration: 30 })).then(bookRes => {
        expect(bookRes.status).to.eq(201);
        const booked = bookRes.body.appointment;
        expect(booked.status).to.eq('pending');
        login('James Alderton');
        api('POST', `/api/appointments/${booked.id}/approve`, { updatedAt: booked.updatedAt }).then(appRes => {
          const confirmed = appRes.body.appointment;
          expect(confirmed.status).to.eq('confirmed');
          cy.clearCookies();
          cy.request({ method: 'POST', url: '/api/auth/login', body: credentials, log: false }).its('status').should('eq', 200);
          api('POST', `/api/appointments/${confirmed.id}/reschedule`, { updatedAt: confirmed.updatedAt, date: newDate, startTime: '14:30', duration: 30, reason: 'Cypress QA reschedule test' }).then(resRes => {
            expect(resRes.status).to.eq(200);
            const rescheduled = resRes.body.appointment;
            expect(rescheduled).to.include({ status: 'pending', date: newDate, startTime: '14:30' });
            api('GET', '/api/notifications').its('body.entries').then(entries => {
              const changeNotice = entries.find(n => n.appointmentId === booked.id && n.action === 'pending' && n.email?.scheduleChange === true);
              expect(changeNotice, 'reschedule pending notification').to.exist;
              expect(changeNotice.email.appointment).to.include({ date: newDate, startTime: '14:30' });
            });
            api('POST', `/api/appointments/${booked.id}/cancel`, { updatedAt: rescheduled.updatedAt, reason: 'Cypress QA TC-44 cleanup' }).its('status').should('eq', 200);
          });
          login('James Alderton');
          api('PUT', `/api/users/${clientId}/active`, { active: false });
        });
      });
    });
  });
  it('TC-45 [partial: No-show future guard and History No-show filter on hosted domain; eligible past No-show marking verified locally]', () => {
    login('Sarah Mitchell');
    create().then(a => {
      detail(a);
      cy.contains('button', 'Record No-show').should('not.exist');
      api('POST', `/api/appointments/${a.id}/no-show`, { updatedAt: a.updatedAt, reason: 'Future guard check' }, false).its('status').should('eq', 409);
      nav('History');
      cy.get('[aria-label="Filter history by status"]').select('no-show').should('have.value', 'no-show');
    });
  });
});
