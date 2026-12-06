// Tool pages fold their explanatory sections. A link to one of them, e.g. /tools/qpcr/#method,
// opens it instead of landing on a closed heading.
function openTarget(){
  const target = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  if (target instanceof HTMLDetailsElement && !target.open){
    target.open = true;
    target.scrollIntoView();
  }
}
openTarget();
addEventListener('hashchange', openTarget);
