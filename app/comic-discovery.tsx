import { Redirect, type Href } from 'expo-router';

export default function RetiredComicDiscovery() {
  return <Redirect href={{ pathname: '/(tabs)/store', params: { channel: 'comic' } } as Href} />;
}
