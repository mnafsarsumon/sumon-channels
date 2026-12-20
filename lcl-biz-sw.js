self.addEventListener('install',function(e){self.skipWaiting();e.waitUntil(caches.open('lcl-biz-v1').then(function(c){return c.addAll(['./lcl-biz.html','./lcl-biz-icon.svg','./lcl-biz-manifest.webmanifest']);}));});
self.addEventListener('fetch',function(e){e.respondWith(fetch(e.request).catch(function(){return caches.match(e.request);}));});
