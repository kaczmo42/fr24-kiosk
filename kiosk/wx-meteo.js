/* Wspólny dostęp do pogody — wyłącznie Open-Meteo (publiczne API bez klucza).
   wxMeteoFetch(url, opts) to cienka nakładka na fetch: ekrany pogody wołają ją
   tak jak wcześniej, a błąd (np. 429) trafia do ich własnej obsługi błędów. */
(function(){
  window.wxMeteoFetch = function(url, opts){
    return fetch(url, opts || {}).then(function(r){
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r;
    });
  };
})();
