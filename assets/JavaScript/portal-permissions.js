(() => {
  'use strict';
  const root=document.documentElement;
  const cards=[...document.querySelectorAll('[data-tool]')];
  if(!cards.length)return;
  async function update(){
    cards.forEach(card=>card.hidden=true);
    if(!root.hasAttribute('data-authorized'))return;
    try{
      const {profile}=await window.PortalAuth.verify();
      await Promise.all(cards.map(async card=>{try{card.hidden=!(await window.PortalAuth.hasToolAccess(card.dataset.tool,profile));}catch{card.hidden=true;}}));
    }catch{cards.forEach(card=>card.hidden=true);}
  }
  new MutationObserver(update).observe(root,{attributes:true,attributeFilter:['data-authorized']});
  update();
})();
