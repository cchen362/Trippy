// The exact bytes "Add to day" sent for these two invented places before the builder moved out of DiscoveryPanel.
export const VERIFIED_PLACE = {
  id: 21,
  name: 'Kiyomizu Temple',
  localName: '清水寺',
  aliases: ['Kiyomizu-dera'],
  description: 'A wooden stage over the maple valley.',
  estimatedDuration: '2h',
  placeRef: 'google:abc123',
  lat: 34.9949,
  lng: 135.785,
  provenance: 'verified',
  photoQuery: 'kyoto temple stage',
  sceneType: 'temple',
};

export const UNVERIFIED_PLACE = { ...VERIFIED_PLACE, localName: null, aliases: null, provenance: 'pending', lat: null, lng: null };

export const VERIFIED_JSON = '{"title":"Kiyomizu Temple","type":"experience","note":"A wooden stage over the maple valley.",'
  + '"lat":34.9949,"lng":135.785,"coordinateSystem":"wgs84","coordinateSource":"places","locationStatus":"resolved",'
  + '"providerId":"google:abc123","locationQuery":"Kiyomizu Temple","locationCity":"Kyoto","locationCountry":"JP",'
  + '"localName":"清水寺","locationAliases":["清水寺","Kiyomizu-dera"],"duration":"2h","source":"discovery",'
  + '"provenance":"verified","photoQuery":"kyoto temple stage","sceneType":"temple"}';

export const UNVERIFIED_JSON = '{"title":"Kiyomizu Temple","type":"experience","note":"A wooden stage over the maple valley.",'
  + '"locationQuery":"Kiyomizu Temple","locationCity":"Kyoto","locationCountry":null,'
  + '"localName":null,"locationAliases":[],"duration":"2h","source":"discovery",'
  + '"provenance":"pending","photoQuery":"kyoto temple stage","sceneType":"temple"}';
