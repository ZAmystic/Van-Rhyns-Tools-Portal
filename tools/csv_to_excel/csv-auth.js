(() => {
  'use strict';
  const root=document.documentElement, login='../../index.html';
  const status=document.getElementById('csvAuthStatus');
  function deny(){status.dataset.state='error';status.querySelector('.auth-title').textContent='Access not assigned';status.querySelector('.auth-description').textContent='Your account does not currently have CSV to Excel access. Contact Management to request it.';}
  async function check(){
    try{const {user,profile}=await window.PortalAuth.verify();if(!(await window.PortalAuth.hasToolAccess('csv_to_excel',profile))){deny();return;}document.getElementById('userName').textContent=user.email||'Signed-in account';root.setAttribute('data-authorized','');}
    catch(error){if(['required','expired','denied'].includes(error?.code)){await window.PortalAuth.clearRejectedSession();location.replace(`${login}?reason=denied`);return;}status.dataset.state='error';status.querySelector('.auth-title').textContent='Unable to verify access';status.querySelector('.auth-description').textContent='Check your connection and reload this page.';}
  }
  document.getElementById('logoutButton').addEventListener('click',async()=>{try{await window.PortalAuth.signOut();}finally{location.replace(`${login}?reason=signedout`);}});
  check();
})();
