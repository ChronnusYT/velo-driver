import React from "react";
import { View, Text, TextInput, TouchableOpacity, ScrollView } from "react-native";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";

export default function Home() {
  return (
    <View style={{ flex: 1, backgroundColor: "#0a0a0a", padding: 16 }}>
      
      {/* Barra de busca */}
      <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 16 }}>
        <View style={{ flex: 1, backgroundColor: "#1a1a1a", flexDirection: "row", borderRadius: 8, padding: 12, alignItems: "center" }}>
          <Ionicons name="search" size={20} color="#0f0" style={{ marginRight: 8 }} />
          <TextInput placeholder="Para onde?" placeholderTextColor="#777" style={{ color: "#fff", flex: 1 }} />
        </View>
        <TouchableOpacity style={{ backgroundColor: "#1a1a1a", marginLeft: 8, padding: 12, borderRadius: 8 }}>
          <MaterialIcons name="schedule" size={20} color="#0f0" />
        </TouchableOpacity>
      </View>

      {/* Locais salvos */}
      <View style={{ marginBottom: 16 }}>
        <Text style={{ color: "#fff", fontWeight: "bold" }}>🏡 Minha Casa</Text>
        <Text style={{ color: "#777" }}>Rua Exemplo, 409</Text>
      </View>

      {/* Sugestões rápidas */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }}>
        {["Moto", "Viagem", "Envios", "Reserve"].map((item, i) => (
          <TouchableOpacity key={i} style={{ backgroundColor: "#1a1a1a", padding: 20, borderRadius: 12, marginRight: 12 }}>
            <Text style={{ color: "#0f0", fontWeight: "bold" }}>{item}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Promoção */}
      <TouchableOpacity style={{ backgroundColor: "#1a1a1a", padding: 20, borderRadius: 12 }}>
        <Text style={{ color: "#fff", fontWeight: "bold" }}>🚀 Promo especial Velo</Text>
        <Text style={{ color: "#777" }}>20% OFF em viagens de Moto</Text>
      </TouchableOpacity>
    </View>
  );
}
