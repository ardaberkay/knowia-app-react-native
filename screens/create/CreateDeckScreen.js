import { useLayoutEffect, useState } from 'react';
import { TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { createDeck } from '../../services/DeckService';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { triggerHaptic } from '../../lib/hapticManager';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import HowToCreateModal from '../../components/modals/HowToCreateModal';
import { DeckForm, EMPTY_DECK_VALUES } from '../decks/EditDeckScreen';

/** "Deste Oluştur" page: the shared deck form, with the guide behind the (?) in the header. */
export default function CreateScreen() {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [howToVisible, setHowToVisible] = useState(false);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity
          onPress={() => {
            triggerHaptic('selection');
            setHowToVisible(true);
          }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={t('form.howToTitle', 'Nasıl oluşturulur?')}
        >
          <PhosphorIcon icon={ICONS.question} size={22} color={colors.text} />
        </TouchableOpacity>
      ),
    });
  }, [navigation, colors.text, t]);

  return (
    <>
      <DeckForm
        mode="create"
        initialValues={EMPTY_DECK_VALUES}
        onSubmit={async (payload, { leave }) => {
          const data = await createDeck(userId, payload);
          // replace: "back" from the new deck returns to Library, not to an empty form
          leave(() => navigation.replace('DeckDetail', { deck: data }));
        }}
      />
      <HowToCreateModal isVisible={howToVisible} onClose={() => setHowToVisible(false)} />
    </>
  );
}
