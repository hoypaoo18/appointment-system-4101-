describe('Hostinger public access', () => {
  it('opens the deployed login page with the sign-in fields', () => {
    cy.visit('/');
    cy.contains('h1', /welcome back/i).should('be.visible');
    cy.get('input[type="email"]').should('be.visible');
    cy.get('input[type="password"]').should('be.visible');
    cy.contains('button', /sign in/i).should('be.visible');
    cy.screenshot('domain-login-page');
  });
});
