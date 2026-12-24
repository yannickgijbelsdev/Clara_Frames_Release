/* frames.koodh.com/tv is the address to type on a TV. The page itself comes from the server and is
   much lighter than this app, so go there before the app starts. */
if (/^\/tv\/?$/.test(location.pathname)) location.replace('/api/public/tv');
